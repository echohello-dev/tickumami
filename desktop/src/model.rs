//! What the server sends, and which tasks each view shows.
use std::collections::HashMap;

use chrono::{Days, NaiveDate};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Clone, Default, Deserialize)]
#[serde(default)]
pub struct State {
    /// Kept as raw JSON so undo can put a record back exactly as it was.
    pub tasks: HashMap<String, Value>,
    pub projects: HashMap<String, Project>,
    pub filters: HashMap<String, Filter>,
}

#[derive(Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub title: String,
    pub description: String,
    pub project_id: String,
    pub parent_id: Option<String>,
    pub priority: u8,
    pub labels: Vec<String>,
    pub due: Option<Due>,
    pub order: f64,
    pub completed_at: Option<String>,
    pub assignee: Option<String>,
}

#[derive(Clone, Default, Deserialize)]
#[serde(default)]
pub struct Due {
    pub date: String,
    pub time: Option<String>,
    pub repeat: Option<String>,
}

#[derive(Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub order: f64,
    pub archived: bool,
    pub inbox: bool,
}

#[derive(Clone, Default, Deserialize)]
#[serde(default)]
pub struct Filter {
    pub id: String,
    pub name: String,
    pub query: String,
    pub order: f64,
}

#[derive(Clone, PartialEq, Debug)]
pub enum View {
    Inbox,
    Today,
    Upcoming,
    Project(String),
    Filter(String),
}

impl State {
    /// True when the project or any ancestor is archived. Missing and cyclic links stop the walk.
    pub fn is_project_archived(&self, id: &str) -> bool {
        let mut seen = std::collections::HashSet::new();
        let mut current = Some(id);
        while let Some(project_id) = current {
            if !seen.insert(project_id) {
                break;
            }
            let Some(project) = self.projects.get(project_id) else {
                break;
            };
            if project.archived {
                return true;
            }
            current = project.parent_id.as_deref();
        }
        false
    }

    pub fn task(&self, id: &str) -> Option<Task> {
        self.tasks
            .get(id)
            .and_then(|v| serde_json::from_value(v.clone()).ok())
    }

    pub fn open_tasks(&self) -> Vec<Task> {
        self.tasks
            .values()
            .filter_map(|v| serde_json::from_value::<Task>(v.clone()).ok())
            .filter(|t| t.completed_at.is_none())
            .filter(|t| !self.is_project_archived(&t.project_id))
            .collect()
    }

    pub fn projects_in_order(&self) -> Vec<Project> {
        let mut list: Vec<_> = self
            .projects
            .values()
            .filter(|p| !p.inbox && !self.is_project_archived(&p.id))
            .cloned()
            .collect();
        list.sort_by(|a, b| {
            a.order
                .total_cmp(&b.order)
                .then_with(|| a.name.cmp(&b.name))
        });
        list
    }

    pub fn filters_in_order(&self) -> Vec<Filter> {
        let mut list: Vec<_> = self.filters.values().cloned().collect();
        list.sort_by(|a, b| {
            a.order
                .total_cmp(&b.order)
                .then_with(|| a.name.cmp(&b.name))
        });
        list
    }

    pub fn title_of(&self, view: &View) -> String {
        match view {
            View::Inbox => "Inbox".into(),
            View::Today => "Today".into(),
            View::Upcoming => "Upcoming".into(),
            View::Project(id) => self
                .projects
                .get(id)
                .map_or_else(|| "Project".into(), |p| p.name.clone()),
            View::Filter(id) => self
                .filters
                .get(id)
                .map_or_else(|| "Filter".into(), |f| f.name.clone()),
        }
    }

    /// Tasks a view lists. `matched` carries the server's answer for saved filters.
    pub fn tasks_for(&self, view: &View, today: NaiveDate, matched: &[String]) -> Vec<Task> {
        let now = today.format("%Y-%m-%d").to_string();
        if let View::Filter(_) = view {
            return matched
                .iter()
                .filter_map(|id| self.task(id))
                .filter(|t| t.completed_at.is_none() && !self.is_project_archived(&t.project_id))
                .collect();
        }
        let mut list: Vec<Task> = self
            .open_tasks()
            .into_iter()
            .filter(|t| match view {
                View::Inbox => t.project_id == "inbox",
                View::Today => t.due.as_ref().is_some_and(|d| d.date <= now),
                View::Upcoming => t.due.as_ref().is_some_and(|d| d.date > now),
                View::Project(id) => &t.project_id == id,
                View::Filter(_) => false,
            })
            .collect();
        let by_date = matches!(view, View::Today | View::Upcoming);
        list.sort_by(|a, b| {
            let when = |t: &Task| {
                t.due.as_ref().map(|d| {
                    (
                        d.date.clone(),
                        d.time.clone().unwrap_or_else(|| "99".into()),
                    )
                })
            };
            let dated = if by_date {
                when(a).cmp(&when(b))
            } else {
                std::cmp::Ordering::Equal
            };
            dated
                .then_with(|| a.priority.cmp(&b.priority))
                .then_with(|| a.order.total_cmp(&b.order))
                .then_with(|| a.id.cmp(&b.id))
        });
        list
    }

    pub fn count(&self, view: &View, today: NaiveDate) -> usize {
        if matches!(view, View::Filter(_)) {
            0
        } else {
            self.tasks_for(view, today, &[]).len()
        }
    }
}

pub fn describe_due(due: &Due, today: NaiveDate) -> String {
    let Ok(date) = NaiveDate::parse_from_str(&due.date, "%Y-%m-%d") else {
        return due.date.clone();
    };
    let day = match (date - today).num_days() {
        0 => "Today".into(),
        1 => "Tomorrow".into(),
        -1 => "Yesterday".into(),
        2..=6 => date.format("%A").to_string(),
        _ => date.format("%-d %b").to_string(),
    };
    let time = due
        .time
        .as_ref()
        .map(|t| format!(" {t}"))
        .unwrap_or_default();
    let repeat = if due.repeat.is_some() { " ↻" } else { "" };
    format!("{day}{time}{repeat}")
}

fn stamp() -> (String, String) {
    (
        uuid::Uuid::new_v4().to_string(),
        chrono::Utc::now().to_rfc3339(),
    )
}

pub fn complete(id: &str) -> Value {
    let (cid, at) = stamp();
    json!({ "cid": cid, "at": at, "type": "complete", "id": id })
}

pub fn update_task(id: &str, value: Value) -> Value {
    let (cid, at) = stamp();
    json!({ "cid": cid, "at": at, "type": "update", "kind": "tasks", "id": id, "value": value })
}

pub fn remove_task(id: &str) -> Value {
    let (cid, at) = stamp();
    json!({ "cid": cid, "at": at, "type": "remove", "kind": "tasks", "id": id })
}

/// Puts records back the way they were.
pub fn restore(records: &[(String, Value)]) -> Value {
    let (cid, at) = stamp();
    let changes: Vec<Value> = records
        .iter()
        .map(|(id, v)| json!({ "kind": "tasks", "id": id, "value": v }))
        .collect();
    json!({ "cid": cid, "at": at, "type": "restore", "changes": changes })
}

/// A new due date that keeps the time and repeat rule the task already has.
pub fn moved_due(task: &Value, today: NaiveDate, days: u64) -> Value {
    let date = today.checked_add_days(Days::new(days)).unwrap_or(today);
    let mut due = task["due"].as_object().cloned().unwrap_or_default();
    due.insert("date".into(), json!(date.format("%Y-%m-%d").to_string()));
    json!({ "due": due })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state() -> State {
        serde_json::from_value(json!({
            "projects": { "inbox": { "id": "inbox", "name": "Inbox", "inbox": true }, "w": { "id": "w", "name": "Work" }, "old": { "id": "old", "name": "Old", "archived": true } },
            "tasks": {
                "late": { "id": "late", "title": "Late", "projectId": "w", "priority": 4, "due": { "date": "2026-12-01" } },
                "now": { "id": "now", "title": "Now", "projectId": "inbox", "priority": 1, "due": { "date": "2026-12-28", "time": "09:00" } },
                "next": { "id": "next", "title": "Next", "projectId": "inbox", "priority": 4, "due": { "date": "2027-01-02" } },
                "done": { "id": "done", "title": "Done", "projectId": "inbox", "priority": 4, "completedAt": "2026-12-28T00:00:00Z" },
                "hidden": { "id": "hidden", "title": "Hidden", "projectId": "old", "priority": 4, "due": { "date": "2026-12-28" } }
            }
        }))
        .unwrap()
    }

    fn ids(view: View) -> Vec<String> {
        let today = NaiveDate::from_ymd_opt(2026, 12, 28).unwrap();
        state()
            .tasks_for(&view, today, &["next".into(), "done".into()])
            .into_iter()
            .map(|t| t.id)
            .collect()
    }

    #[test]
    fn views_show_the_right_open_tasks() {
        assert_eq!(ids(View::Today), ["late", "now"]);
        assert_eq!(ids(View::Upcoming), ["next"]);
        assert_eq!(ids(View::Inbox), ["now", "next"]);
        assert_eq!(ids(View::Project("w".into())), ["late"]);
        assert_eq!(ids(View::Filter("f".into())), ["next"]);
    }

    #[test]
    fn rescheduling_keeps_time_and_repeat() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 31).unwrap();
        let task =
            json!({ "due": { "date": "2026-12-01", "time": "09:00", "repeat": "every week" } });
        assert_eq!(
            moved_due(&task, today, 1),
            json!({ "due": { "date": "2027-01-01", "time": "09:00", "repeat": "every week" } })
        );
    }
    #[test]
    fn task_commands_and_undo() {
        let value = json!({"title": "Updated"});
        let update = update_task("a", value.clone());
        assert_eq!(update["value"], value);
        assert_eq!(update["kind"], "tasks");
        for (cmd, kind) in [
            (complete("a"), "complete"),
            (update, "update"),
            (remove_task("a"), "remove"),
        ] {
            assert_eq!(cmd["id"], "a");
            assert_eq!(cmd["type"], kind);
            assert!(uuid::Uuid::parse_str(cmd["cid"].as_str().unwrap()).is_ok());
            assert!(chrono::DateTime::parse_from_rfc3339(cmd["at"].as_str().unwrap()).is_ok());
        }
        assert_eq!(
            restore(&[("a".into(), value.clone())])["changes"],
            json!([{"kind":"tasks","id":"a","value":value}])
        );
    }

    #[test]
    fn counts_and_server_filter_order() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 28).unwrap();
        let s = state();
        let filter = View::Filter("f".into());
        assert_eq!(s.count(&View::Today, today), 2);
        assert_eq!(s.count(&View::Upcoming, today), 1);
        assert_eq!(s.count(&filter, today), 0);
        let matched = ["next", "missing", "done", "late"].map(String::from);
        let tasks = s.tasks_for(&filter, today, &matched);
        assert_eq!(
            tasks.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(),
            ["next", "late"]
        );
    }

    #[test]
    fn archived_ancestors_hide_child_projects_and_tasks() {
        let s: State = serde_json::from_value(json!({
            "projects": {
                "inbox": { "id": "inbox", "name": "Inbox", "inbox": true },
                "w": { "id": "w", "name": "Work", "archived": true },
                "child": { "id": "child", "name": "Child", "parentId": "w" },
                "other": { "id": "other", "name": "Other" },
                "loop": { "id": "loop", "name": "Loop", "parentId": "loop" }
            },
            "tasks": {
                "nested": { "id": "nested", "title": "Nested", "projectId": "child", "priority": 4, "due": { "date": "2026-12-28" } },
                "visible": { "id": "visible", "title": "Visible", "projectId": "other", "priority": 4, "due": { "date": "2026-12-28" } }
            }
        }))
        .unwrap();
        assert!(s.is_project_archived("child"));
        assert!(!s.is_project_archived("other"));
        assert!(!s.is_project_archived("missing"));
        assert!(!s.is_project_archived("loop"));
        assert_eq!(
            s.open_tasks()
                .iter()
                .map(|t| t.id.as_str())
                .collect::<Vec<_>>(),
            ["visible"]
        );
        let today = NaiveDate::from_ymd_opt(2026, 12, 28).unwrap();
        assert!(
            s.tasks_for(&View::Project("child".into()), today, &[])
                .is_empty()
        );
        assert_eq!(
            s.tasks_for(&View::Today, today, &[])
                .iter()
                .map(|t| t.id.as_str())
                .collect::<Vec<_>>(),
            ["visible"]
        );
        let listed: Vec<String> = s.projects_in_order().into_iter().map(|p| p.id).collect();
        assert!(listed.contains(&"other".into()));
        assert!(!listed.contains(&"child".into()));
        assert!(!listed.contains(&"w".into()));
        let matched = ["nested".into(), "visible".into()];
        assert_eq!(
            s.tasks_for(&View::Filter("f".into()), today, &matched)
                .iter()
                .map(|t| t.id.as_str())
                .collect::<Vec<_>>(),
            ["visible"]
        );
    }

    #[test]
    fn due_labels_and_missing_dates() {
        let today = NaiveDate::from_ymd_opt(2024, 2, 28).unwrap();
        let mut due = Due {
            date: "2024-02-29".into(),
            time: Some("10:00".into()),
            repeat: Some("daily".into()),
        };
        assert_eq!(describe_due(&due, today), "Tomorrow 10:00 ↻");
        due.date = "invalid".into();
        assert_eq!(describe_due(&due, today), "invalid");
        assert_eq!(
            moved_due(&json!({}), today, 1),
            json!({"due":{"date":"2024-02-29"}})
        );
        assert_eq!(
            moved_due(&json!({"due":null}), today, u64::MAX),
            json!({"due":{"date":"2024-02-28"}})
        );
    }
}
