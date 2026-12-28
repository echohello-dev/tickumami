//! Pure board layout grouping, section metadata parsing, and command builders.
use std::collections::{HashMap, HashSet};
use std::time::Duration;

use serde::Deserialize;
use serde_json::{Value, json};

use crate::api::Config;
use crate::model::{self, State, Task, View};

pub const UNSECTIONED_TITLE: &str = "No section";

/// How tasks in the current view are laid out.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Layout {
    #[default]
    List,
    Board,
}

impl Layout {
    pub fn from_server(raw: &str) -> Self {
        match raw {
            "board" => Self::Board,
            _ => Self::List,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::List => "list",
            Self::Board => "board",
        }
    }

    pub fn toggle(self) -> Self {
        match self {
            Self::List => Self::Board,
            Self::Board => Self::List,
        }
    }
}

/// A project section from `/api/state`.
#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Section {
    pub id: String,
    pub project_id: String,
    pub name: String,
    pub description: String,
    pub order: f64,
    pub collapsed: bool,
}

/// Supplementary metadata parsed from `/api/state` without altering `model::State`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ExtraState {
    pub sections: HashMap<String, Section>,
    pub project_layouts: HashMap<String, Layout>,
    pub labels: Vec<String>,
    pub comments_by_task: HashMap<String, Vec<String>>,
}

impl ExtraState {
    /// Extracts sections, project layouts, labels, and task comments from a `/api/state` response.
    pub fn from_api_response(data: &Value) -> Self {
        let root = data.get("state").unwrap_or(data);

        let sections: HashMap<String, Section> = root
            .get("sections")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .unwrap_or_default();

        let mut project_layouts = HashMap::new();
        if let Some(projects) = root.get("projects").and_then(Value::as_object) {
            for (id, project) in projects {
                if let Some(raw) = project.get("layout").and_then(Value::as_str) {
                    project_layouts.insert(id.clone(), Layout::from_server(raw));
                }
            }
        }

        let mut labels = Vec::new();
        if let Some(label_map) = root.get("labels").and_then(Value::as_object) {
            let mut entries: Vec<(f64, String)> = label_map
                .values()
                .filter_map(|label| {
                    let name = label.get("name")?.as_str()?.trim();
                    if name.is_empty() {
                        return None;
                    }
                    let order = label.get("order").and_then(Value::as_f64).unwrap_or(0.0);
                    Some((order, name.to_string()))
                })
                .collect();
            entries.sort_by(|a, b| a.0.total_cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
            labels = entries.into_iter().map(|(_, name)| name).collect();
        }

        let mut comments_by_task: HashMap<String, Vec<String>> = HashMap::new();
        if let Some(comments) = root.get("comments").and_then(Value::as_object) {
            for comment in comments.values() {
                let Some(task_id) = comment.get("taskId").and_then(Value::as_str) else {
                    continue;
                };
                let Some(body) = comment.get("body").and_then(Value::as_str) else {
                    continue;
                };
                if !body.trim().is_empty() {
                    comments_by_task
                        .entry(task_id.to_string())
                        .or_default()
                        .push(body.to_string());
                }
            }
        }

        Self {
            sections,
            project_layouts,
            labels,
            comments_by_task,
        }
    }
}

/// Fetches supplementary `/api/state` metadata using the existing desktop connection config.
pub fn fetch_extra_state(config: &Config) -> Option<ExtraState> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(5)))
        .timeout_recv_response(Some(Duration::from_secs(15)))
        .build()
        .into();
    let url = format!("{}/api/state", config.url.trim_end_matches('/'));
    let mut request = agent.get(url);
    if !config.token.is_empty() {
        request = request.header("Authorization", format!("Bearer {}", config.token));
    }
    let body: Value = request.call().ok()?.body_mut().read_json().ok()?;
    Some(ExtraState::from_api_response(&body))
}

/// One column in a board view.
#[derive(Clone)]
pub struct BoardColumn {
    /// Column key stable across renders (`"none"`, section id, or `"project:<id>"`).
    pub key: String,
    /// Section id for tasks in this column (`None` for the project's unsectioned column).
    pub section_id: Option<String>,
    pub title: String,
    pub description: String,
    pub collapsed: bool,
    pub tasks: Vec<Task>,
}

/// Reads a task's `sectionId` directly from `model::State`'s raw task JSON map.
pub fn task_section_id(state: &State, task_id: &str) -> Option<String> {
    state
        .tasks
        .get(task_id)
        .and_then(|v| v.get("sectionId"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
}

/// Returns a project's sections sorted deterministically by order, name, then id.
pub fn sections_for_project(sections: &HashMap<String, Section>, project_id: &str) -> Vec<Section> {
    let mut list: Vec<Section> = sections
        .values()
        .filter(|s| s.project_id == project_id)
        .cloned()
        .collect();
    list.sort_by(|a, b| {
        a.order
            .total_cmp(&b.order)
            .then_with(|| a.name.cmp(&b.name))
            .then_with(|| a.id.cmp(&b.id))
    });
    list
}

/// Aggregates `(completed, total)` direct subtask counts by `parentId` in a single pass.
pub fn subtask_counts_by_parent(state: &State) -> HashMap<String, (usize, usize)> {
    let mut counts: HashMap<String, (usize, usize)> = HashMap::new();
    for value in state.tasks.values() {
        let Some(parent_id) = value
            .get("parentId")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
        else {
            continue;
        };
        let entry = counts.entry(parent_id.to_string()).or_insert((0, 0));
        entry.1 += 1;
        if value
            .get("completedAt")
            .and_then(Value::as_str)
            .is_some_and(|s| !s.is_empty())
        {
            entry.0 += 1;
        }
    }
    counts
}

/// Groups a project's tasks into a "No section" column followed by every section in the project.
///
/// Subtasks whose parent is also in `tasks` are omitted as separate board cards (their parent
/// card shows the subtask count), while subtasks whose parent is absent remain visible so
/// filtered board views never drop matching subtasks.
pub fn group_for_project_board(
    state: &State,
    sections: &HashMap<String, Section>,
    project_id: &str,
    tasks: &[Task],
) -> Vec<BoardColumn> {
    let ordered_sections = sections_for_project(sections, project_id);
    let known_section_ids: HashSet<&str> = ordered_sections.iter().map(|s| s.id.as_str()).collect();
    let visible_ids: HashSet<&str> = tasks.iter().map(|t| t.id.as_str()).collect();

    let mut unsectioned = Vec::new();
    let mut by_section: HashMap<String, Vec<Task>> = HashMap::new();

    for task in tasks {
        if task
            .parent_id
            .as_deref()
            .is_some_and(|pid| visible_ids.contains(pid))
        {
            continue;
        }
        match task_section_id(state, &task.id) {
            Some(sid) if known_section_ids.contains(sid.as_str()) => {
                by_section.entry(sid).or_default().push(task.clone());
            }
            _ => unsectioned.push(task.clone()),
        }
    }

    sort_board_cards(&mut unsectioned);
    let mut columns = Vec::with_capacity(ordered_sections.len() + 1);
    columns.push(BoardColumn {
        key: format!("none:{project_id}"),
        section_id: None,
        title: UNSECTIONED_TITLE.to_string(),
        description: String::new(),
        collapsed: false,
        tasks: unsectioned,
    });

    for section in ordered_sections {
        let mut cards = by_section.remove(&section.id).unwrap_or_default();
        sort_board_cards(&mut cards);
        columns.push(BoardColumn {
            key: section.id.clone(),
            section_id: Some(section.id),
            title: section.name,
            description: section.description,
            collapsed: section.collapsed,
            tasks: cards,
        });
    }

    columns
}

/// Groups tasks across multiple projects (Today, Upcoming, Filter, or Label views) into columns
/// keyed by project and section.
pub fn group_for_multi_project_board(
    state: &State,
    sections: &HashMap<String, Section>,
    tasks: &[Task],
) -> Vec<BoardColumn> {
    let visible_ids: HashSet<&str> = tasks.iter().map(|t| t.id.as_str()).collect();
    let mut buckets: HashMap<(String, Option<String>), Vec<Task>> = HashMap::new();

    for task in tasks {
        if task
            .parent_id
            .as_deref()
            .is_some_and(|pid| visible_ids.contains(pid))
        {
            continue;
        }
        let section_id = task_section_id(state, &task.id).filter(|sid| {
            sections
                .get(sid)
                .is_some_and(|s| s.project_id == task.project_id)
        });
        buckets
            .entry((task.project_id.clone(), section_id))
            .or_default()
            .push(task.clone());
    }

    let mut keys: Vec<(String, Option<String>)> = buckets.keys().cloned().collect();
    keys.sort_by(|(pa, sa), (pb, sb)| {
        cmp_project_key(state, pa, pb)
            .then_with(|| cmp_section_key(sections, sa.as_deref(), sb.as_deref()))
    });

    keys.into_iter()
        .map(|(project_id, section_id)| {
            let mut cards = buckets
                .remove(&(project_id.clone(), section_id.clone()))
                .unwrap_or_default();
            sort_board_cards(&mut cards);
            let project_name = state
                .projects
                .get(&project_id)
                .map_or_else(|| "Inbox".to_string(), |p| p.name.clone());
            let (title, description, collapsed) =
                match section_id.as_deref().and_then(|sid| sections.get(sid)) {
                    Some(section) => (
                        format!("{project_name} / {}", section.name),
                        section.description.clone(),
                        false,
                    ),
                    None => (project_name, String::new(), false),
                };
            let key = match &section_id {
                Some(sid) => format!("{project_id}:{sid}"),
                None => format!("{project_id}:none"),
            };
            BoardColumn {
                key,
                section_id,
                title,
                description,
                collapsed,
                tasks: cards,
            }
        })
        .collect()
}

fn cmp_project_key<'a>(state: &'a State, a: &'a str, b: &'a str) -> std::cmp::Ordering {
    let key = |id: &'a str| match state.projects.get(id) {
        Some(p) => (
            if p.inbox { 0u8 } else { 1u8 },
            p.order,
            p.name.as_str(),
            id,
        ),
        None => (2u8, f64::INFINITY, id, id),
    };
    let (ka_rank, ka_order, ka_name, ka_id) = key(a);
    let (kb_rank, kb_order, kb_name, kb_id) = key(b);
    ka_rank
        .cmp(&kb_rank)
        .then_with(|| ka_order.total_cmp(&kb_order))
        .then_with(|| ka_name.cmp(kb_name))
        .then_with(|| ka_id.cmp(kb_id))
}

fn cmp_section_key(
    sections: &HashMap<String, Section>,
    a: Option<&str>,
    b: Option<&str>,
) -> std::cmp::Ordering {
    let key = |id: Option<&str>| match id.and_then(|sid| sections.get(sid)) {
        Some(s) => (1u8, s.order, s.name.as_str(), s.id.as_str()),
        None => (0u8, f64::NEG_INFINITY, "", ""),
    };
    let (ka_rank, ka_order, ka_name, ka_id) = key(a);
    let (kb_rank, kb_order, kb_name, kb_id) = key(b);
    ka_rank
        .cmp(&kb_rank)
        .then_with(|| ka_order.total_cmp(&kb_order))
        .then_with(|| ka_name.cmp(kb_name))
        .then_with(|| ka_id.cmp(kb_id))
}

fn sort_board_cards(cards: &mut [Task]) {
    cards.sort_by(|a, b| {
        a.order
            .total_cmp(&b.order)
            .then_with(|| a.priority.cmp(&b.priority))
            .then_with(|| a.id.cmp(&b.id))
    });
}

/// Returns the project id backing `view`, if the view corresponds to a single project (including Inbox).
pub fn project_id_for_view(view: &View) -> Option<&str> {
    match view {
        View::Inbox => Some("inbox"),
        View::Project(id) => Some(id.as_str()),
        View::Today | View::Upcoming | View::Filter(_) => None,
    }
}

/// Stable key for per-view layout overrides.
pub fn view_key(view: &View, active_label: Option<&str>) -> String {
    if let Some(label) = active_label {
        return format!("label:{}", label.to_lowercase());
    }
    match view {
        View::Inbox => "project:inbox".into(),
        View::Today => "today".into(),
        View::Upcoming => "upcoming".into(),
        View::Project(id) => format!("project:{id}"),
        View::Filter(id) => format!("filter:{id}"),
    }
}

/// Resolves the active layout for the current view, preferring local overrides over server defaults.
pub fn active_layout(
    view: &View,
    active_label: Option<&str>,
    overrides: &HashMap<String, Layout>,
    server_layouts: &HashMap<String, Layout>,
) -> Layout {
    let key = view_key(view, active_label);
    if let Some(layout) = overrides.get(&key) {
        return *layout;
    }
    if active_label.is_none()
        && let Some(project_id) = project_id_for_view(view)
        && let Some(layout) = server_layouts.get(project_id)
    {
        return *layout;
    }
    Layout::List
}

/// Computes the next section order for appending a section to `project_id`.
pub fn next_section_order(sections: &HashMap<String, Section>, project_id: &str) -> f64 {
    sections
        .values()
        .filter(|s| s.project_id == project_id)
        .map(|s| s.order)
        .fold(0.0_f64, f64::max)
        + 1.0
}

fn stamp() -> (String, String) {
    (
        uuid::Uuid::new_v4().to_string(),
        chrono::Utc::now().to_rfc3339(),
    )
}

/// Builds a server command that moves `task_id` into `section_id` (`None` = No section).
pub fn move_to_section(task_id: &str, section_id: Option<&str>) -> Value {
    model::update_task(task_id, json!({ "sectionId": section_id }))
}

/// Builds a server command that saves a project's preferred layout (`list` or `board`).
pub fn set_project_layout(project_id: &str, layout: Layout) -> Value {
    let (cid, at) = stamp();
    json!({
        "cid": cid,
        "at": at,
        "type": "update",
        "kind": "projects",
        "id": project_id,
        "value": { "layout": layout.as_str() }
    })
}

/// Builds a server command that collapses or expands a project section.
pub fn toggle_section_collapsed(section_id: &str, collapsed: bool) -> Value {
    let (cid, at) = stamp();
    json!({
        "cid": cid,
        "at": at,
        "type": "update",
        "kind": "sections",
        "id": section_id,
        "value": { "collapsed": collapsed }
    })
}

/// Builds a server command that creates a new section in `project_id`.
pub fn add_section(project_id: &str, name: &str, order: f64) -> (String, Value) {
    let (cid, at) = stamp();
    let id = uuid::Uuid::new_v4().to_string();
    let cmd = json!({
        "cid": cid,
        "at": at,
        "type": "add",
        "kind": "sections",
        "id": id,
        "value": {
            "projectId": project_id,
            "name": name,
            "order": order
        }
    });
    (id, cmd)
}

/// Finds the adjacent section id (`-1` = previous column, `+1` = next column) on a project board.
pub fn adjacent_section_id(
    sections: &HashMap<String, Section>,
    project_id: &str,
    current: Option<&str>,
    delta: isize,
) -> Option<Option<String>> {
    let mut slots: Vec<Option<String>> = vec![None];
    slots.extend(
        sections_for_project(sections, project_id)
            .into_iter()
            .map(|s| Some(s.id)),
    );
    let pos = slots
        .iter()
        .position(|slot| slot.as_deref() == current)
        .unwrap_or(0) as isize;
    let target = pos + delta;
    if target < 0 || target >= slots.len() as isize {
        return None;
    }
    Some(slots[target as usize].clone())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::NaiveDate;

    fn sample_api_payload() -> Value {
        json!({
            "rev": 7,
            "state": {
                "projects": {
                    "inbox": { "id": "inbox", "name": "Inbox", "inbox": true, "order": -1, "layout": "list" },
                    "work": { "id": "work", "name": "Work", "order": 1, "layout": "board" },
                    "home": { "id": "home", "name": "Home", "order": 2, "layout": "list" }
                },
                "sections": {
                    "s_done": { "id": "s_done", "projectId": "work", "name": "Review", "description": "Waiting on feedback", "order": 2.0, "collapsed": false },
                    "s_doing": { "id": "s_doing", "projectId": "work", "name": "In Progress", "description": "", "order": 1.0, "collapsed": false },
                    "s_empty": { "id": "s_empty", "projectId": "work", "name": "Icebox", "description": "", "order": 3.0, "collapsed": true },
                    "s_home": { "id": "s_home", "projectId": "home", "name": "Kitchen", "description": "", "order": 1.0, "collapsed": false }
                },
                "labels": {
                    "l2": { "id": "l2", "name": "ui", "order": 2.0 },
                    "l1": { "id": "l1", "name": "desktop", "order": 1.0 }
                },
                "comments": {
                    "c1": { "id": "c1", "taskId": "t1", "body": "Remember dark mode" }
                },
                "tasks": {
                    "t1": { "id": "t1", "title": "Draft board", "projectId": "work", "sectionId": null, "priority": 2, "order": 1.0 },
                    "t2": { "id": "t2", "title": "Build columns", "projectId": "work", "sectionId": "s_doing", "priority": 1, "order": 2.0 },
                    "t2_sub": { "id": "t2_sub", "title": "Column header", "projectId": "work", "sectionId": "s_doing", "parentId": "t2", "priority": 4, "order": 1.0 },
                    "t2_sub_done": { "id": "t2_sub_done", "title": "Card ring", "projectId": "work", "sectionId": "s_doing", "parentId": "t2", "priority": 4, "order": 2.0, "completedAt": "2026-12-28T00:00:00Z" },
                    "t3": { "id": "t3", "title": "Orphan section task", "projectId": "work", "sectionId": "deleted_section", "priority": 3, "order": 3.0 },
                    "t4": { "id": "t4", "title": "Verify PR", "projectId": "work", "sectionId": "s_done", "priority": 1, "order": 1.0 },
                    "t5": { "id": "t5", "title": "Fix kettle", "projectId": "home", "sectionId": "s_home", "priority": 3, "order": 1.0 }
                }
            }
        })
    }

    fn sample_state_and_extra() -> (State, ExtraState) {
        let payload = sample_api_payload();
        let state: State = serde_json::from_value(payload["state"].clone()).unwrap();
        let extra = ExtraState::from_api_response(&payload);
        (state, extra)
    }

    #[test]
    fn extra_state_parses_sections_layouts_labels_and_comments() {
        let (_, extra) = sample_state_and_extra();
        assert_eq!(extra.sections.len(), 4);
        assert_eq!(extra.project_layouts.get("work"), Some(&Layout::Board));
        assert_eq!(extra.project_layouts.get("home"), Some(&Layout::List));
        assert_eq!(extra.labels, vec!["desktop", "ui"]);
        assert_eq!(
            extra.comments_by_task.get("t1"),
            Some(&vec!["Remember dark mode".to_string()])
        );
    }

    #[test]
    fn project_board_groups_by_ordered_sections_and_keeps_empty_sections() {
        let (state, extra) = sample_state_and_extra();
        let today = NaiveDate::from_ymd_opt(2026, 12, 28).unwrap();
        let tasks = state.tasks_for(&View::Project("work".into()), today, &[]);

        let columns = group_for_project_board(&state, &extra.sections, "work", &tasks);
        let titles: Vec<_> = columns.iter().map(|c| c.title.as_str()).collect();
        assert_eq!(
            titles,
            vec!["No section", "In Progress", "Review", "Icebox"]
        );

        // t1 (null sectionId) and t3 (deleted sectionId) land in No section.
        let unsectioned_ids: Vec<_> = columns[0].tasks.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(unsectioned_ids, vec!["t1", "t3"]);

        // t2_sub is nested under t2 (which is present), so only t2 shows as a board card.
        let doing_ids: Vec<_> = columns[1].tasks.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(doing_ids, vec!["t2"]);
        let counts = subtask_counts_by_parent(&state);
        assert_eq!(counts.get("t2"), Some(&(1, 2)));
        assert_eq!(counts.get("t1"), None);

        // Review has t4; Icebox is empty and collapsed.
        assert_eq!(columns[2].tasks.len(), 1);
        assert_eq!(columns[2].tasks[0].id, "t4");
        assert!(columns[3].tasks.is_empty());
        assert!(columns[3].collapsed);
    }

    #[test]
    fn filtered_board_keeps_matching_subtask_when_parent_is_filtered_out() {
        let (state, extra) = sample_state_and_extra();
        let sub_only = vec![state.task("t2_sub").unwrap()];
        let columns = group_for_project_board(&state, &extra.sections, "work", &sub_only);
        assert_eq!(columns[1].title, "In Progress");
        assert_eq!(columns[1].tasks.len(), 1);
        assert_eq!(columns[1].tasks[0].id, "t2_sub");
    }

    #[test]
    fn multi_project_board_groups_by_project_and_section_in_order() {
        let (state, extra) = sample_state_and_extra();
        let tasks = state.open_tasks();
        let columns = group_for_multi_project_board(&state, &extra.sections, &tasks);
        let titles: Vec<_> = columns.iter().map(|c| c.title.as_str()).collect();
        assert_eq!(
            titles,
            vec![
                "Work",
                "Work / In Progress",
                "Work / Review",
                "Home / Kitchen"
            ]
        );
    }

    #[test]
    fn active_layout_respects_overrides_and_server_project_defaults() {
        let (_, extra) = sample_state_and_extra();
        let mut overrides = HashMap::new();

        assert_eq!(
            active_layout(
                &View::Project("work".into()),
                None,
                &overrides,
                &extra.project_layouts
            ),
            Layout::Board
        );
        assert_eq!(
            active_layout(&View::Today, None, &overrides, &extra.project_layouts),
            Layout::List
        );

        overrides.insert(view_key(&View::Project("work".into()), None), Layout::List);
        assert_eq!(
            active_layout(
                &View::Project("work".into()),
                None,
                &overrides,
                &extra.project_layouts
            ),
            Layout::List
        );
    }

    #[test]
    fn adjacent_section_id_navigates_columns_and_respects_bounds() {
        let (_, extra) = sample_state_and_extra();
        assert_eq!(adjacent_section_id(&extra.sections, "work", None, -1), None);
        assert_eq!(
            adjacent_section_id(&extra.sections, "work", None, 1),
            Some(Some("s_doing".into()))
        );
        assert_eq!(
            adjacent_section_id(&extra.sections, "work", Some("s_doing"), -1),
            Some(None)
        );
        assert_eq!(
            adjacent_section_id(&extra.sections, "work", Some("s_doing"), 1),
            Some(Some("s_done".into()))
        );
        assert_eq!(
            adjacent_section_id(&extra.sections, "work", Some("s_empty"), 1),
            None
        );
    }

    #[test]
    fn command_builders_produce_valid_server_payloads() {
        let move_cmd = move_to_section("t1", Some("s_doing"));
        assert_eq!(move_cmd["type"], "update");
        assert_eq!(move_cmd["kind"], "tasks");
        assert_eq!(move_cmd["id"], "t1");
        assert_eq!(move_cmd["value"]["sectionId"], "s_doing");

        let clear_cmd = move_to_section("t1", None);
        assert!(clear_cmd["value"]["sectionId"].is_null());

        let layout_cmd = set_project_layout("work", Layout::Board);
        assert_eq!(layout_cmd["kind"], "projects");
        assert_eq!(layout_cmd["value"]["layout"], "board");

        let collapse_cmd = toggle_section_collapsed("s_doing", true);
        assert_eq!(collapse_cmd["kind"], "sections");
        assert_eq!(collapse_cmd["value"]["collapsed"], true);

        let (id, add_cmd) = add_section("work", "QA", 4.0);
        assert!(!id.is_empty());
        assert_eq!(add_cmd["type"], "add");
        assert_eq!(add_cmd["kind"], "sections");
        assert_eq!(add_cmd["id"], id);
        assert_eq!(add_cmd["value"]["projectId"], "work");
        assert_eq!(add_cmd["value"]["name"], "QA");
        assert_eq!(add_cmd["value"]["order"], 4.0);
    }
}
