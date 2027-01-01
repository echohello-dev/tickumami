//! Pure search, filtering, and command-matching logic for the desktop app.
use std::collections::{BTreeMap, HashMap, HashSet};

use crate::model::{Filter, Project, State, Task};

/// Controls what `search_state` includes in its results.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SearchOptions {
    pub include_completed: bool,
    pub include_archived_projects: bool,
}

/// A label hit with the number of open tasks currently carrying it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LabelMatch {
    pub name: String,
    pub open_count: usize,
}

/// Keyboard-accessible view jumps and workspace actions offered in the search menu.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CommandKind {
    ShowToday,
    ShowInbox,
    ShowUpcoming,
    ToggleBoardLayout,
    NewTask,
    Refresh,
}

/// A matched command entry ready for display and keyboard selection.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CommandMatch {
    pub kind: CommandKind,
    pub label: &'static str,
    pub shortcut: &'static str,
}

/// Grouped results returned by [`search_state`] and [`search_state_with_extra`].
#[derive(Clone, Default)]
pub struct SearchResults {
    pub projects: Vec<Project>,
    pub labels: Vec<LabelMatch>,
    pub filters: Vec<Filter>,
    pub tasks: Vec<Task>,
    pub commands: Vec<CommandMatch>,
}

impl SearchResults {
    pub fn is_empty(&self) -> bool {
        self.projects.is_empty()
            && self.labels.is_empty()
            && self.filters.is_empty()
            && self.tasks.is_empty()
            && self.commands.is_empty()
    }

    pub fn total_count(&self) -> usize {
        self.projects.len()
            + self.labels.len()
            + self.filters.len()
            + self.tasks.len()
            + self.commands.len()
    }
}

/// A single selectable item in the flattened keyboard-navigation order.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SearchHit {
    Project(String),
    Label(String),
    Filter(String),
    Task(String),
    Command(CommandKind),
}

struct CommandSpec {
    kind: CommandKind,
    label: &'static str,
    keywords: &'static str,
    shortcut: &'static str,
}

#[cfg(target_os = "macos")]
const SHORTCUT_TODAY: &str = "⌘1";
#[cfg(not(target_os = "macos"))]
const SHORTCUT_TODAY: &str = "Ctrl+1";

#[cfg(target_os = "macos")]
const SHORTCUT_INBOX: &str = "⌘2";
#[cfg(not(target_os = "macos"))]
const SHORTCUT_INBOX: &str = "Ctrl+2";

#[cfg(target_os = "macos")]
const SHORTCUT_UPCOMING: &str = "⌘3";
#[cfg(not(target_os = "macos"))]
const SHORTCUT_UPCOMING: &str = "Ctrl+3";

#[cfg(target_os = "macos")]
const SHORTCUT_BOARD: &str = "⌘B";
#[cfg(not(target_os = "macos"))]
const SHORTCUT_BOARD: &str = "Ctrl+B";

#[cfg(target_os = "macos")]
const SHORTCUT_NEW: &str = "⌘N";
#[cfg(not(target_os = "macos"))]
const SHORTCUT_NEW: &str = "Ctrl+N";

#[cfg(target_os = "macos")]
const SHORTCUT_REFRESH: &str = "⌘R";
#[cfg(not(target_os = "macos"))]
const SHORTCUT_REFRESH: &str = "Ctrl+R";

const COMMANDS: &[CommandSpec] = &[
    CommandSpec {
        kind: CommandKind::ShowToday,
        label: "Go to Today",
        keywords: "today view schedule",
        shortcut: SHORTCUT_TODAY,
    },
    CommandSpec {
        kind: CommandKind::ShowInbox,
        label: "Go to Inbox",
        keywords: "inbox view triage",
        shortcut: SHORTCUT_INBOX,
    },
    CommandSpec {
        kind: CommandKind::ShowUpcoming,
        label: "Go to Upcoming",
        keywords: "upcoming view calendar future",
        shortcut: SHORTCUT_UPCOMING,
    },
    CommandSpec {
        kind: CommandKind::ToggleBoardLayout,
        label: "Toggle Board / List layout",
        keywords: "board list kanban layout columns sections",
        shortcut: SHORTCUT_BOARD,
    },
    CommandSpec {
        kind: CommandKind::NewTask,
        label: "Add new task",
        keywords: "new add quick create task",
        shortcut: SHORTCUT_NEW,
    },
    CommandSpec {
        kind: CommandKind::Refresh,
        label: "Refresh from server",
        keywords: "refresh sync reload",
        shortcut: SHORTCUT_REFRESH,
    },
];

#[derive(Clone, Debug, PartialEq, Eq)]
enum Token {
    Label(String),
    Project(String),
    Assignee(String),
    Priority(u8),
    Text(String),
}

fn tokenize(query: &str) -> Vec<Token> {
    query
        .split_whitespace()
        .filter_map(|raw| {
            let lower = raw.to_lowercase();
            if let Some(rest) = lower.strip_prefix('@') {
                return (!rest.is_empty()).then(|| Token::Label(rest.to_string()));
            }
            if let Some(rest) = lower.strip_prefix('#') {
                return (!rest.is_empty()).then(|| Token::Project(rest.to_string()));
            }
            if let Some(rest) = lower.strip_prefix('+') {
                return (!rest.is_empty()).then(|| Token::Assignee(rest.to_string()));
            }
            match lower.as_str() {
                "p1" => Some(Token::Priority(1)),
                "p2" => Some(Token::Priority(2)),
                "p3" => Some(Token::Priority(3)),
                "p4" => Some(Token::Priority(4)),
                _ => Some(Token::Text(lower)),
            }
        })
        .collect()
}

/// True when the project or any ancestor is archived. Missing and cyclic links stop the walk.
fn project_is_archived(state: &State, project_id: &str) -> bool {
    let mut seen = HashSet::new();
    let mut current = Some(project_id);
    while let Some(id) = current {
        if !seen.insert(id) {
            break;
        }
        let Some(project) = state.projects.get(id) else {
            break;
        };
        if project.archived {
            return true;
        }
        current = project.parent_id.as_deref();
    }
    false
}

/// Collects every distinct label from open tasks and `extra_labels`, sorted by name.
pub fn collect_labels(state: &State, extra_labels: &[String]) -> Vec<LabelMatch> {
    let mut counts: BTreeMap<String, (String, usize)> = BTreeMap::new();
    for name in extra_labels {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            continue;
        }
        counts
            .entry(trimmed.to_lowercase())
            .or_insert_with(|| (trimmed.to_string(), 0));
    }
    for task in state
        .open_tasks()
        .into_iter()
        .filter(|task| !project_is_archived(state, &task.project_id))
    {
        for label in task.labels {
            let trimmed = label.trim();
            if trimmed.is_empty() {
                continue;
            }
            let entry = counts
                .entry(trimmed.to_lowercase())
                .or_insert_with(|| (trimmed.to_string(), 0));
            entry.1 += 1;
        }
    }
    let mut labels: Vec<LabelMatch> = counts
        .into_values()
        .map(|(name, open_count)| LabelMatch { name, open_count })
        .collect();
    labels.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.name.cmp(&b.name))
    });
    labels
}

/// Returns open tasks carrying `label` (case-insensitive), sorted by priority, order, then id.
pub fn tasks_with_label(state: &State, label: &str) -> Vec<Task> {
    let needle = label.trim().to_lowercase();
    if needle.is_empty() {
        return Vec::new();
    }
    let mut list: Vec<Task> = state
        .open_tasks()
        .into_iter()
        .filter(|task| !project_is_archived(state, &task.project_id))
        .filter(|task| task.labels.iter().any(|l| l.to_lowercase() == needle))
        .collect();
    list.sort_by(|a, b| {
        a.priority
            .cmp(&b.priority)
            .then_with(|| a.order.total_cmp(&b.order))
            .then_with(|| a.id.cmp(&b.id))
    });
    list
}

/// Searches tasks, projects, labels, filters, and commands using only `model::State`.
#[cfg(test)]
pub fn search_state(state: &State, query: &str, options: SearchOptions) -> SearchResults {
    search_state_with_extra(state, query, options, &[], &HashMap::new())
}

/// Searches tasks, projects, labels, filters, and commands with optional server labels and comments.
pub fn search_state_with_extra(
    state: &State,
    query: &str,
    options: SearchOptions,
    extra_labels: &[String],
    comments_by_task: &HashMap<String, Vec<String>>,
) -> SearchResults {
    let trimmed = query.trim();
    let tokens = tokenize(trimmed);

    if tokens.is_empty() {
        return SearchResults {
            commands: COMMANDS
                .iter()
                .map(|c| CommandMatch {
                    kind: c.kind,
                    label: c.label,
                    shortcut: c.shortcut,
                })
                .collect(),
            ..SearchResults::default()
        };
    }

    let query_lower = trimmed.to_lowercase();
    let only_text_or_project = tokens
        .iter()
        .all(|t| matches!(t, Token::Text(_) | Token::Project(_)));
    let only_text_or_label = tokens
        .iter()
        .all(|t| matches!(t, Token::Text(_) | Token::Label(_)));
    let only_text = tokens.iter().all(|t| matches!(t, Token::Text(_)));

    let mut projects: Vec<Project> = if only_text_or_project {
        state
            .projects
            .values()
            .filter(|p| options.include_archived_projects || !project_is_archived(state, &p.id))
            .filter(|p| {
                let name = p.name.to_lowercase();
                tokens.iter().all(|token| match token {
                    Token::Text(q) | Token::Project(q) => name.contains(q.as_str()),
                    _ => false,
                })
            })
            .cloned()
            .collect()
    } else {
        Vec::new()
    };
    projects.sort_by(|a, b| {
        a.inbox
            .cmp(&b.inbox)
            .reverse()
            .then_with(|| a.order.total_cmp(&b.order))
            .then_with(|| a.name.cmp(&b.name))
    });

    let labels: Vec<LabelMatch> = if only_text_or_label {
        collect_labels(state, extra_labels)
            .into_iter()
            .filter(|label| {
                let name = label.name.to_lowercase();
                tokens.iter().all(|token| match token {
                    Token::Text(q) | Token::Label(q) => name.contains(q.as_str()),
                    _ => false,
                })
            })
            .collect()
    } else {
        Vec::new()
    };

    let mut filters: Vec<Filter> = if only_text {
        state
            .filters
            .values()
            .filter(|f| {
                let name = f.name.to_lowercase();
                let fq = f.query.to_lowercase();
                tokens.iter().all(|token| match token {
                    Token::Text(q) => name.contains(q.as_str()) || fq.contains(q.as_str()),
                    _ => false,
                })
            })
            .cloned()
            .collect()
    } else {
        Vec::new()
    };
    filters.sort_by(|a, b| {
        a.order
            .total_cmp(&b.order)
            .then_with(|| a.name.cmp(&b.name))
    });

    let mut tasks: Vec<Task> = state
        .tasks
        .values()
        .filter_map(|v| serde_json::from_value::<Task>(v.clone()).ok())
        .filter(|task| options.include_completed || task.completed_at.is_none())
        .filter(|task| {
            options.include_archived_projects || !project_is_archived(state, &task.project_id)
        })
        .filter(|task| task_matches_tokens(task, state, &tokens, comments_by_task))
        .collect();

    tasks.sort_by(|a, b| {
        a.completed_at
            .is_some()
            .cmp(&b.completed_at.is_some())
            .then_with(|| title_rank(a, &query_lower).cmp(&title_rank(b, &query_lower)))
            .then_with(|| a.priority.cmp(&b.priority))
            .then_with(|| a.order.total_cmp(&b.order))
            .then_with(|| a.id.cmp(&b.id))
    });

    let commands: Vec<CommandMatch> = if only_text {
        COMMANDS
            .iter()
            .filter(|cmd| {
                let label = cmd.label.to_lowercase();
                tokens.iter().all(|token| match token {
                    Token::Text(q) => {
                        label.contains(q.as_str()) || cmd.keywords.contains(q.as_str())
                    }
                    _ => false,
                })
            })
            .map(|c| CommandMatch {
                kind: c.kind,
                label: c.label,
                shortcut: c.shortcut,
            })
            .collect()
    } else {
        Vec::new()
    };

    SearchResults {
        projects,
        labels,
        filters,
        tasks,
        commands,
    }
}

/// Filters a slice of tasks in-place using the same token syntax (`@label`, `#project`, `+assignee`, `p1`-`p4`, text)
/// and comment map used by [`search_state_with_extra`].
pub fn filter_tasks(
    tasks: &[Task],
    state: &State,
    query: &str,
    comments_by_task: &HashMap<String, Vec<String>>,
) -> Vec<Task> {
    let tokens = tokenize(query.trim());
    if tokens.is_empty() {
        return tasks.to_vec();
    }
    tasks
        .iter()
        .filter(|task| task_matches_tokens(task, state, &tokens, comments_by_task))
        .cloned()
        .collect()
}

fn task_matches_tokens(
    task: &Task,
    state: &State,
    tokens: &[Token],
    comments_by_task: &HashMap<String, Vec<String>>,
) -> bool {
    let title = task.title.to_lowercase();
    let description = task.description.to_lowercase();
    let project_name = state
        .projects
        .get(&task.project_id)
        .map(|p| p.name.to_lowercase())
        .unwrap_or_default();
    let labels_lower: Vec<String> = task.labels.iter().map(|l| l.to_lowercase()).collect();
    let assignee_lower = task
        .assignee
        .as_deref()
        .map(str::to_lowercase)
        .unwrap_or_default();
    let comments = comments_by_task.get(&task.id);

    tokens.iter().all(|token| match token {
        Token::Label(q) => labels_lower.iter().any(|l| l.contains(q.as_str())),
        Token::Project(q) => project_name.contains(q.as_str()),
        Token::Assignee(q) => assignee_lower.contains(q.as_str()),
        Token::Priority(p) => task.priority == *p,
        Token::Text(q) => {
            title.contains(q.as_str())
                || description.contains(q.as_str())
                || project_name.contains(q.as_str())
                || labels_lower.iter().any(|l| l.contains(q.as_str()))
                || assignee_lower.contains(q.as_str())
                || comments.is_some_and(|list| {
                    list.iter()
                        .any(|body| body.to_lowercase().contains(q.as_str()))
                })
        }
    })
}

fn title_rank(task: &Task, query_lower: &str) -> u8 {
    let title = task.title.to_lowercase();
    if title == query_lower {
        0
    } else if title.starts_with(query_lower) {
        1
    } else if title.contains(query_lower) {
        2
    } else {
        3
    }
}

/// Flattens grouped search results into the exact order used for Up/Down keyboard navigation.
pub fn flatten_hits(results: &SearchResults, max_tasks: usize) -> Vec<SearchHit> {
    let mut hits = Vec::with_capacity(
        results.projects.len()
            + results.labels.len()
            + results.filters.len()
            + results.tasks.len().min(max_tasks)
            + results.commands.len(),
    );
    for project in &results.projects {
        hits.push(SearchHit::Project(project.id.clone()));
    }
    for label in &results.labels {
        hits.push(SearchHit::Label(label.name.clone()));
    }
    for filter in &results.filters {
        hits.push(SearchHit::Filter(filter.id.clone()));
    }
    for task in results.tasks.iter().take(max_tasks) {
        hits.push(SearchHit::Task(task.id.clone()));
    }
    for command in &results.commands {
        hits.push(SearchHit::Command(command.kind));
    }
    hits
}

/// Maps a flattened hit index into the direct-child index of the grouped search results list,
/// accounting for one group heading element before each non-empty section.
pub fn child_index_for_hit(
    results: &SearchResults,
    max_tasks: usize,
    hit_index: usize,
) -> Option<usize> {
    let groups = [
        results.projects.len(),
        results.labels.len(),
        results.filters.len(),
        results.tasks.len().min(max_tasks),
        results.commands.len(),
    ];
    let mut remaining = hit_index;
    let mut child_idx = 0usize;
    for count in groups {
        if count == 0 {
            continue;
        }
        // One heading child precedes the group's hit rows.
        child_idx += 1;
        if remaining < count {
            return Some(child_idx + remaining);
        }
        child_idx += count;
        remaining -= count;
    }
    None
}

/// Moves `index` cyclically by `delta` (`-1` for previous, `+1` for next) across `len` items.
pub fn step_selection(current: usize, delta: isize, len: usize) -> usize {
    if len == 0 {
        return 0;
    }
    let len_i = len as isize;
    let base = (current.min(len - 1)) as isize;
    (base + delta).rem_euclid(len_i) as usize
}

/// Records a non-empty search query at the front of `recent`, deduplicating case-insensitively.
pub fn push_recent_search(recent: &mut Vec<String>, query: &str, max_items: usize) {
    let trimmed = query.trim();
    if trimmed.is_empty() || max_items == 0 {
        return;
    }
    recent.retain(|item| !item.eq_ignore_ascii_case(trimmed));
    recent.insert(0, trimmed.to_string());
    recent.truncate(max_items);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample_state() -> State {
        serde_json::from_value(json!({
            "projects": {
                "inbox": { "id": "inbox", "name": "Inbox", "inbox": true, "order": -1 },
                "work": { "id": "work", "name": "Work", "order": 1 },
                "home": { "id": "home", "name": "Home", "order": 2 },
                "old": { "id": "old", "name": "Archive", "order": 3, "archived": true }
            },
            "filters": {
                "f1": { "id": "f1", "name": "Urgent work", "query": "p1 & #Work", "order": 1 }
            },
            "tasks": {
                "t1": {
                    "id": "t1",
                    "title": "Buy milk",
                    "description": "Oat milk from corner shop",
                    "projectId": "home",
                    "priority": 2,
                    "labels": ["errands", "groceries"],
                    "order": 1.0
                },
                "t2": {
                    "id": "t2",
                    "title": "Ship board view",
                    "description": "Wire milk-smooth transitions",
                    "projectId": "work",
                    "priority": 1,
                    "labels": ["desktop", "ui"],
                    "assignee": "sam",
                    "order": 2.0
                },
                "t3": {
                    "id": "t3",
                    "title": "Old milk note",
                    "description": "Completed errand",
                    "projectId": "home",
                    "priority": 4,
                    "labels": ["errands"],
                    "completedAt": "2026-12-27T10:00:00Z",
                    "order": 3.0
                },
                "t4": {
                    "id": "t4",
                    "title": "Archived project task",
                    "description": "milk in archive",
                    "projectId": "old",
                    "priority": 1,
                    "labels": ["legacy"],
                    "order": 4.0
                }
            }
        }))
        .unwrap()
    }

    #[test]
    fn empty_query_returns_commands_only() {
        let state = sample_state();
        let results = search_state(&state, "   ", SearchOptions::default());
        assert!(results.tasks.is_empty());
        assert!(results.projects.is_empty());
        assert!(results.labels.is_empty());
        assert!(results.filters.is_empty());
        assert!(!results.commands.is_empty());
        assert_eq!(results.commands[0].kind, CommandKind::ShowToday);
    }

    #[test]
    fn matches_tasks_projects_labels_and_filters_case_insensitively() {
        let state = sample_state();

        let milk = search_state(&state, "MILK", SearchOptions::default());
        let ids: Vec<_> = milk.tasks.iter().map(|t| t.id.as_str()).collect();
        // Title match ("Buy milk") ranks ahead of description-only match ("Ship board view").
        assert_eq!(ids, vec!["t1", "t2"]);

        let work = search_state(&state, "work", SearchOptions::default());
        assert_eq!(work.projects.len(), 1);
        assert_eq!(work.projects[0].id, "work");
        assert_eq!(work.filters.len(), 1);
        assert_eq!(work.filters[0].id, "f1");
        assert_eq!(work.tasks.len(), 1);
        assert_eq!(work.tasks[0].id, "t2");

        let label = search_state(&state, "errand", SearchOptions::default());
        assert_eq!(label.labels.len(), 1);
        assert_eq!(label.labels[0].name, "errands");
        assert_eq!(label.labels[0].open_count, 1);
    }

    #[test]
    fn include_completed_and_archived_options_are_respected() {
        let state = sample_state();

        let with_done = search_state(
            &state,
            "milk",
            SearchOptions {
                include_completed: true,
                include_archived_projects: false,
            },
        );
        let ids: Vec<_> = with_done.tasks.iter().map(|t| t.id.as_str()).collect();
        // Completed tasks always sort after open tasks.
        assert_eq!(ids, vec!["t1", "t2", "t3"]);

        let with_archived = search_state(
            &state,
            "archive",
            SearchOptions {
                include_completed: false,
                include_archived_projects: true,
            },
        );
        assert_eq!(with_archived.projects.len(), 1);
        assert_eq!(with_archived.projects[0].id, "old");
        assert_eq!(with_archived.tasks.len(), 1);
        assert_eq!(with_archived.tasks[0].id, "t4");
    }

    #[test]
    fn structured_tokens_filter_by_label_project_priority_and_assignee() {
        let state = sample_state();

        let by_label = search_state(&state, "@desktop", SearchOptions::default());
        assert_eq!(by_label.tasks.len(), 1);
        assert_eq!(by_label.tasks[0].id, "t2");
        assert_eq!(by_label.labels.len(), 1);
        assert_eq!(by_label.labels[0].name, "desktop");
        assert!(by_label.projects.is_empty());

        let by_project = search_state(&state, "#home milk", SearchOptions::default());
        assert_eq!(by_project.tasks.len(), 1);
        assert_eq!(by_project.tasks[0].id, "t1");

        let by_priority = search_state(&state, "p1 +sam", SearchOptions::default());
        assert_eq!(by_priority.tasks.len(), 1);
        assert_eq!(by_priority.tasks[0].id, "t2");
        assert!(by_priority.commands.is_empty());
    }

    #[test]
    fn extra_labels_and_comments_participate_in_search() {
        let state = sample_state();
        let extra_labels = vec!["waiting".to_string(), "errands".to_string()];
        let mut comments = HashMap::new();
        comments.insert("t1".to_string(), vec!["Check organic aisle".to_string()]);

        let label_hit = search_state_with_extra(
            &state,
            "wait",
            SearchOptions::default(),
            &extra_labels,
            &comments,
        );
        assert_eq!(label_hit.labels.len(), 1);
        assert_eq!(label_hit.labels[0].name, "waiting");
        assert_eq!(label_hit.labels[0].open_count, 0);

        let comment_hit = search_state_with_extra(
            &state,
            "organic",
            SearchOptions::default(),
            &extra_labels,
            &comments,
        );
        assert_eq!(comment_hit.tasks.len(), 1);
        assert_eq!(comment_hit.tasks[0].id, "t1");

        let project_tasks = vec![state.task("t1").unwrap(), state.task("t2").unwrap()];
        let live_filtered = filter_tasks(&project_tasks, &state, "organic", &comments);
        assert_eq!(live_filtered.len(), 1);
        assert_eq!(live_filtered[0].id, "t1");
    }

    #[test]
    fn filter_tasks_filters_in_place_preserving_order() {
        let state = sample_state();
        let no_comments = HashMap::new();
        let tasks = vec![state.task("t2").unwrap(), state.task("t1").unwrap()];
        let filtered = filter_tasks(&tasks, &state, "@groceries", &no_comments);
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].id, "t1");

        let all = filter_tasks(&tasks, &state, "   ", &no_comments);
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].id, "t2");
    }

    #[test]
    fn tasks_with_label_matches_case_insensitively() {
        let state = sample_state();
        let list = tasks_with_label(&state, "ERRANDS");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, "t1");
    }

    #[test]
    fn flatten_hits_and_keyboard_stepping_wrap_cleanly() {
        let state = sample_state();
        let results = search_state(&state, "work", SearchOptions::default());
        let hits = flatten_hits(&results, 10);
        assert_eq!(
            hits,
            vec![
                SearchHit::Project("work".into()),
                SearchHit::Filter("f1".into()),
                SearchHit::Task("t2".into()),
            ]
        );
        assert_eq!(step_selection(0, 1, hits.len()), 1);
        assert_eq!(step_selection(2, 1, hits.len()), 0);
        assert_eq!(step_selection(0, -1, hits.len()), 2);
        assert_eq!(step_selection(0, 1, 0), 0);

        // Groups present: Projects (heading 0, item 1), Filters (heading 2, item 3), Tasks (heading 4, item 5).
        assert_eq!(child_index_for_hit(&results, 10, 0), Some(1));
        assert_eq!(child_index_for_hit(&results, 10, 1), Some(3));
        assert_eq!(child_index_for_hit(&results, 10, 2), Some(5));
        assert_eq!(child_index_for_hit(&results, 10, 3), None);
    }

    #[test]
    fn child_index_for_hit_handles_wraparound_with_capped_tasks() {
        let mut results = SearchResults::default();
        for i in 0..25 {
            results.tasks.push(Task {
                id: format!("t{i}"),
                title: format!("Task {i}"),
                ..Task::default()
            });
        }
        let hits = flatten_hits(&results, 20);
        assert_eq!(hits.len(), 20);
        let wrapped = step_selection(0, -1, hits.len());
        assert_eq!(wrapped, 19);
        // Tasks heading is child 0, so the 20th task (hit index 19) is child 20.
        assert_eq!(child_index_for_hit(&results, 20, wrapped), Some(20));
        assert_eq!(child_index_for_hit(&results, 20, 20), None);
    }

    #[test]
    fn archived_ancestors_hide_nested_projects_tasks_and_labels_cycle_safely() {
        let state: State = serde_json::from_value(json!({
            "projects": {
                "root": { "id": "root", "name": "Archive Root", "order": 1, "archived": true },
                "child": { "id": "child", "name": "Archive Child", "parentId": "root", "order": 2 },
                "grand": { "id": "grand", "name": "Archive Grand", "parentId": "child", "order": 3 },
                "visible": { "id": "visible", "name": "Archive Visible", "order": 4 },
                "loop_a": { "id": "loop_a", "name": "Archive Loop A", "parentId": "loop_b", "order": 5 },
                "loop_b": { "id": "loop_b", "name": "Archive Loop B", "parentId": "loop_a", "order": 6 },
                "self_loop": { "id": "self_loop", "name": "Archive Self", "parentId": "self_loop", "order": 7 },
                "orphan": { "id": "orphan", "name": "Archive Orphan", "parentId": "missing", "order": 8 },
                "archived_loop_a": { "id": "archived_loop_a", "name": "Archive Cycle", "parentId": "archived_loop_b", "archived": true, "order": 9 },
                "archived_loop_b": { "id": "archived_loop_b", "name": "Archive Cycle B", "parentId": "archived_loop_a", "order": 10 }
            },
            "tasks": {
                "t_child": { "id": "t_child", "title": "Archive nested", "projectId": "child", "priority": 4, "labels": ["hidden"], "order": 1.0 },
                "t_grand": { "id": "t_grand", "title": "Archive nested", "projectId": "grand", "priority": 1, "labels": ["hidden"], "order": 2.0 },
                "t_visible": { "id": "t_visible", "title": "Archive nested", "projectId": "visible", "priority": 2, "labels": ["shown"], "order": 3.0 },
                "t_loop": { "id": "t_loop", "title": "Archive nested", "projectId": "loop_a", "priority": 3, "labels": ["shown"], "order": 4.0 },
                "t_orphan": { "id": "t_orphan", "title": "Archive nested", "projectId": "orphan", "priority": 4, "labels": ["shown"], "order": 5.0 },
                "t_archived_cycle": { "id": "t_archived_cycle", "title": "Archive nested", "projectId": "archived_loop_b", "priority": 1, "labels": ["hidden"], "order": 6.0 }
            }
        }))
        .unwrap();

        let hidden = search_state(&state, "archive", SearchOptions::default());
        let project_ids: Vec<_> = hidden.projects.iter().map(|p| p.id.as_str()).collect();
        assert_eq!(
            project_ids,
            vec!["visible", "loop_a", "loop_b", "self_loop", "orphan"]
        );
        let task_ids: Vec<_> = hidden.tasks.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(task_ids, vec!["t_visible", "t_loop", "t_orphan"]);

        let labels = collect_labels(&state, &[]);
        let label_names: Vec<_> = labels.iter().map(|l| l.name.as_str()).collect();
        assert_eq!(label_names, vec!["shown"]);
        assert_eq!(labels[0].open_count, 3);
        let shown_ids: Vec<_> = tasks_with_label(&state, "shown")
            .into_iter()
            .map(|t| t.id)
            .collect();
        assert_eq!(shown_ids, vec!["t_visible", "t_loop", "t_orphan"]);

        let with_archived = search_state(
            &state,
            "archive",
            SearchOptions {
                include_completed: false,
                include_archived_projects: true,
            },
        );
        assert_eq!(with_archived.projects.len(), 10);
        assert_eq!(with_archived.tasks.len(), 6);
    }

    #[test]
    fn recent_searches_deduplicate_and_cap() {
        let mut recent = Vec::new();
        push_recent_search(&mut recent, "  milk ", 3);
        push_recent_search(&mut recent, "board", 3);
        push_recent_search(&mut recent, "MILK", 3);
        assert_eq!(recent, vec!["MILK", "board"]);

        push_recent_search(&mut recent, "p1", 3);
        push_recent_search(&mut recent, "@home", 3);
        assert_eq!(recent, vec!["@home", "p1", "MILK"]);

        push_recent_search(&mut recent, "   ", 3);
        assert_eq!(recent, vec!["@home", "p1", "MILK"]);
    }
}
