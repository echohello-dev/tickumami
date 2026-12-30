//! The window: sidebar, search bar, list/board views, and task detail.
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use chrono::NaiveDate;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::input::{Input, InputEvent, InputState, Textarea, TextareaState};
use gpui_kit::component::{Sizable, TitleBar, h_flex, v_flex};
use gpui_kit::prelude::*;
use gpui_kit::*;
use serde_json::{Value, json};

use crate::api::{ApiError, Client, Config};
use crate::board::{self, BoardColumn, ExtraState, Layout, Section};
use crate::brand;
use crate::model::{self, State, Task, View, describe_due};
use crate::search::{
    self, CommandKind, SearchHit, SearchOptions, SearchResults, collect_labels, flatten_hits,
    push_recent_search, search_state_with_extra, step_selection, tasks_with_label,
};
use crate::theme::{self, Palette};
use crate::{
    CloseDetail, FocusSearch, NewTask, Refresh, SearchNext, SearchPrev, ShowInbox, ShowToday,
    ShowUpcoming, ToggleBoard,
};

const MAX_SEARCH_TASKS: usize = 20;
const MAX_RECENT_SEARCHES: usize = 6;

#[cfg(target_os = "macos")]
const SEARCH_HINT: &str = "⌘K";
#[cfg(not(target_os = "macos"))]
const SEARCH_HINT: &str = "Ctrl+K";

pub struct Main {
    config: Config,
    client: Client,
    state: State,
    extra: ExtraState,
    view: View,
    active_label: Option<String>,
    layouts: HashMap<String, Layout>,
    collapsed_unsectioned: HashSet<String>,
    /// Task ids the server matched for the saved filter being shown.
    matched: Vec<String>,
    selected: Option<String>,
    quick: Entity<InputState>,
    search_input: Entity<InputState>,
    search_query: String,
    search_open: bool,
    search_include_completed: bool,
    search_index: usize,
    search_scroll: ScrollHandle,
    recent_searches: Vec<String>,
    adding_section: bool,
    section_input: Entity<InputState>,
    title: Entity<InputState>,
    notes: Entity<TextareaState>,
    url: Entity<InputState>,
    token: Entity<InputState>,
    error: Option<String>,
    connecting: bool,
    undo: Option<(String, Vec<(String, Value)>)>,
    focus: FocusHandle,
    changed: Arc<AtomicBool>,
    stop: Arc<AtomicBool>,
    _subscriptions: Vec<Subscription>,
}

impl Drop for Main {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

fn today() -> NaiveDate {
    chrono::Local::now().date_naive()
}

impl Main {
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        theme::apply(window, cx);
        let config = Config::load();
        let quick = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder("Add a task: Call the bank tomorrow 4pm #Home p1")
        });
        let search_input = cx.new(|cx| {
            InputState::new(window, cx)
                .placeholder("Search tasks, #projects, @labels, p1… (↑↓ Enter Esc)")
        });
        let section_input =
            cx.new(|cx| InputState::new(window, cx).placeholder("Section name (Enter to add)"));
        let title = cx.new(|cx| InputState::new(window, cx).placeholder("Task name"));
        let notes = cx.new(|cx| TextareaState::new(window, cx).placeholder("Notes"));
        let url = cx.new(|cx| InputState::new(window, cx).default_value(config.url.clone()));
        let token = cx.new(|cx| {
            InputState::new(window, cx)
                .default_value(config.token.clone())
                .placeholder("Only if the server asks for one")
        });
        let subscriptions = vec![
            cx.subscribe_in(&quick, window, |this, input, event, window, cx| {
                if let InputEvent::PressEnter { .. } = event {
                    let text = input.read(cx).value().trim().to_string();
                    if !text.is_empty() {
                        this.quick_add(text, window, cx);
                    }
                }
            }),
            cx.subscribe_in(
                &search_input,
                window,
                |this, input, event, window, cx| match event {
                    InputEvent::Change => {
                        this.search_query = input.read(cx).value().to_string();
                        this.search_index = 0;
                        this.reveal_selected_search_hit();
                        cx.notify();
                    }
                    InputEvent::PressEnter { .. } => {
                        this.activate_selected_search_hit(window, cx);
                    }
                    _ => {}
                },
            ),
            cx.subscribe_in(&section_input, window, |this, input, event, window, cx| {
                if let InputEvent::PressEnter { .. } = event {
                    let name = input.read(cx).value().trim().to_string();
                    if !name.is_empty() {
                        this.create_section(name, window, cx);
                    }
                }
            }),
            cx.subscribe_in(&title, window, |this, _, event, _, cx| {
                if matches!(event, InputEvent::PressEnter { .. } | InputEvent::Blur) {
                    this.save_detail(cx);
                }
            }),
            cx.subscribe_in(&notes, window, |this, _, event, _, cx| {
                if matches!(event, InputEvent::Blur) {
                    this.save_detail(cx);
                }
            }),
            cx.observe_window_appearance(window, |_, window, cx| theme::apply(window, cx)),
        ];
        let focus = cx.focus_handle();
        focus.focus(window, cx);
        let client = Client::new(config.clone());
        let mut this = Self {
            config,
            client,
            state: State::default(),
            extra: ExtraState::default(),
            view: View::Today,
            active_label: None,
            layouts: HashMap::new(),
            collapsed_unsectioned: HashSet::new(),
            matched: Vec::new(),
            selected: None,
            quick,
            search_input,
            search_query: String::new(),
            search_open: false,
            search_include_completed: false,
            search_index: 0,
            search_scroll: ScrollHandle::new(),
            recent_searches: Vec::new(),
            adding_section: false,
            section_input,
            title,
            notes,
            url,
            token,
            error: None,
            connecting: false,
            undo: None,
            focus,
            changed: Arc::default(),
            stop: Arc::default(),
            _subscriptions: subscriptions,
        };
        this.connect(cx);
        this
    }

    pub fn focus_quick_add(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.quick.update(cx, |input, cx| input.focus(window, cx));
    }

    fn open_search(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.connecting {
            return;
        }
        self.search_open = true;
        self.search_index = 0;
        self.reveal_selected_search_hit();
        self.search_input
            .update(cx, |input, cx| input.focus(window, cx));
        cx.notify();
    }

    fn close_search(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.search_open = false;
        self.focus.focus(window, cx);
        cx.notify();
    }

    fn set_search_query(&mut self, query: String, window: &mut Window, cx: &mut Context<Self>) {
        self.search_query = query.clone();
        self.search_index = 0;
        self.reveal_selected_search_hit();
        self.search_input.update(cx, |input, cx| {
            input.set_value(query, window, cx);
            input.focus(window, cx);
        });
        cx.notify();
    }

    fn reveal_selected_search_hit(&self) {
        let results = self.search_results();
        if self.search_index == 0 {
            self.search_scroll.scroll_to_top_of_item(0);
        } else if let Some(child_ix) =
            search::child_index_for_hit(&results, MAX_SEARCH_TASKS, self.search_index)
        {
            self.search_scroll.scroll_to_item(child_ix);
        }
    }

    fn search_results(&self) -> SearchResults {
        search_state_with_extra(
            &self.state,
            &self.search_query,
            SearchOptions {
                include_completed: self.search_include_completed,
                include_archived_projects: false,
            },
            &self.extra.labels,
            &self.extra.comments_by_task,
        )
    }

    fn step_search(&mut self, delta: isize, cx: &mut Context<Self>) {
        if !self.search_open {
            return;
        }
        let results = self.search_results();
        let hits = flatten_hits(&results, MAX_SEARCH_TASKS);
        self.search_index = step_selection(self.search_index, delta, hits.len());
        if self.search_index == 0 {
            self.search_scroll.scroll_to_top_of_item(0);
        } else if let Some(child_ix) =
            search::child_index_for_hit(&results, MAX_SEARCH_TASKS, self.search_index)
        {
            self.search_scroll.scroll_to_item(child_ix);
        }
        cx.notify();
    }

    fn activate_selected_search_hit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let hits = flatten_hits(&self.search_results(), MAX_SEARCH_TASKS);
        if hits.is_empty() {
            return;
        }
        let idx = self.search_index.min(hits.len() - 1);
        self.activate_search_hit(hits[idx].clone(), window, cx);
    }

    fn activate_search_hit(&mut self, hit: SearchHit, window: &mut Window, cx: &mut Context<Self>) {
        push_recent_search(
            &mut self.recent_searches,
            &self.search_query,
            MAX_RECENT_SEARCHES,
        );
        self.search_open = false;
        match hit {
            SearchHit::Project(id) => {
                if id == "inbox" {
                    self.show(View::Inbox, cx);
                } else {
                    self.show(View::Project(id), cx);
                }
                self.focus.focus(window, cx);
            }
            SearchHit::Label(name) => {
                self.show_label(name, cx);
                self.focus.focus(window, cx);
            }
            SearchHit::Filter(id) => {
                self.show(View::Filter(id), cx);
                self.focus.focus(window, cx);
            }
            SearchHit::Task(id) => {
                if let Some(task) = self.state.task(&id) {
                    if task.project_id == "inbox" {
                        self.view = View::Inbox;
                    } else if self.state.projects.contains_key(&task.project_id) {
                        self.view = View::Project(task.project_id.clone());
                    }
                    self.active_label = None;
                    self.adding_section = false;
                    self.matched.clear();
                    self.select(&task, window, cx);
                }
            }
            SearchHit::Command(kind) => match kind {
                CommandKind::ShowToday => {
                    self.show(View::Today, cx);
                    self.focus.focus(window, cx);
                }
                CommandKind::ShowInbox => {
                    self.show(View::Inbox, cx);
                    self.focus.focus(window, cx);
                }
                CommandKind::ShowUpcoming => {
                    self.show(View::Upcoming, cx);
                    self.focus.focus(window, cx);
                }
                CommandKind::ToggleBoardLayout => {
                    self.toggle_layout(cx);
                    self.focus.focus(window, cx);
                }
                CommandKind::NewTask => self.focus_quick_add(window, cx),
                CommandKind::Refresh => {
                    self.refresh(cx);
                    self.focus.focus(window, cx);
                }
            },
        }
        cx.notify();
    }

    fn current_layout(&self) -> Layout {
        board::active_layout(
            &self.view,
            self.active_label.as_deref(),
            &self.layouts,
            &self.extra.project_layouts,
        )
    }

    fn set_layout(&mut self, layout: Layout, cx: &mut Context<Self>) {
        let key = board::view_key(&self.view, self.active_label.as_deref());
        self.layouts.insert(key, layout);
        if self.active_label.is_none()
            && let Some(project_id) = board::project_id_for_view(&self.view)
        {
            self.extra
                .project_layouts
                .insert(project_id.to_string(), layout);
            self.send(vec![board::set_project_layout(project_id, layout)], cx);
        }
        cx.notify();
    }

    fn toggle_layout(&mut self, cx: &mut Context<Self>) {
        if self.connecting {
            return;
        }
        let next = self.current_layout().toggle();
        self.set_layout(next, cx);
    }

    fn current_tasks(&self) -> Vec<Task> {
        let base = if let Some(label) = &self.active_label {
            tasks_with_label(&self.state, label)
        } else {
            self.state.tasks_for(&self.view, today(), &self.matched)
        };
        if self.search_open && !self.search_query.trim().is_empty() {
            search::filter_tasks(
                &base,
                &self.state,
                &self.search_query,
                &self.extra.comments_by_task,
            )
        } else {
            base
        }
    }

    fn current_title(&self) -> String {
        if let Some(label) = &self.active_label {
            format!("@{label}")
        } else {
            self.state.title_of(&self.view)
        }
    }

    fn move_task_section(
        &mut self,
        task_id: &str,
        section_id: Option<String>,
        cx: &mut Context<Self>,
    ) {
        if let Some(record) = self.state.tasks.get_mut(task_id) {
            record["sectionId"] = match &section_id {
                Some(id) => json!(id),
                None => Value::Null,
            };
        }
        self.send(
            vec![board::move_to_section(task_id, section_id.as_deref())],
            cx,
        );
        cx.notify();
    }

    fn toggle_column_collapsed(&mut self, column: &BoardColumn, cx: &mut Context<Self>) {
        if let Some(section_id) = &column.section_id {
            let next = !column.collapsed;
            if let Some(section) = self.extra.sections.get_mut(section_id) {
                section.collapsed = next;
            }
            self.send(vec![board::toggle_section_collapsed(section_id, next)], cx);
        } else if !self.collapsed_unsectioned.remove(&column.key) {
            self.collapsed_unsectioned.insert(column.key.clone());
        }
        cx.notify();
    }

    fn create_section(&mut self, name: String, window: &mut Window, cx: &mut Context<Self>) {
        let Some(project_id) = board::project_id_for_view(&self.view).map(str::to_string) else {
            return;
        };
        let order = board::next_section_order(&self.extra.sections, &project_id);
        let (id, cmd) = board::add_section(&project_id, &name, order);
        self.extra.sections.insert(
            id.clone(),
            Section {
                id,
                project_id,
                name,
                description: String::new(),
                order,
                collapsed: false,
            },
        );
        self.adding_section = false;
        self.section_input
            .update(cx, |input, cx| input.set_value("", window, cx));
        self.send(vec![cmd], cx);
        cx.notify();
    }

    /// Loads the state and follows the server's change stream.
    fn connect(&mut self, cx: &mut Context<Self>) {
        self.stop.store(true, Ordering::Relaxed);
        self.stop = Arc::default();
        self.changed = Arc::default();
        let (client, changed, stop) =
            (self.client.clone(), self.changed.clone(), self.stop.clone());
        std::thread::spawn(move || {
            while !stop.load(Ordering::Relaxed) {
                client.watch(|| {
                    changed.store(true, Ordering::Relaxed);
                    !stop.load(Ordering::Relaxed)
                });
                std::thread::sleep(Duration::from_secs(3));
            }
        });
        let (changed, stop) = (self.changed.clone(), self.stop.clone());
        cx.spawn(async move |this, cx| {
            while !stop.load(Ordering::Relaxed) {
                if changed.swap(false, Ordering::Relaxed)
                    && this.update(cx, |this, cx| this.refresh(cx)).is_err()
                {
                    return;
                }
                cx.background_executor()
                    .timer(Duration::from_millis(200))
                    .await;
            }
        })
        .detach();
        self.refresh(cx);
    }

    fn refresh(&mut self, cx: &mut Context<Self>) {
        let client = self.client.clone();
        let config = self.config.clone();
        let query = match &self.view {
            View::Filter(id) => self.state.filters.get(id).map(|f| f.query.clone()),
            _ => None,
        };
        let work = cx.background_executor().spawn(async move {
            let state = client.state()?;
            let matched = match query {
                Some(query) => client.filter(&query)?,
                None => Vec::new(),
            };
            let extra = board::fetch_extra_state(&config);
            Ok::<_, ApiError>((state, matched, extra))
        });
        cx.spawn(async move |this, cx| {
            let result = work.await;
            let _ = this.update(cx, |this, cx| {
                match result {
                    Ok((state, matched, extra)) => {
                        this.state = state;
                        this.matched = matched;
                        if let Some(extra) = extra {
                            this.extra = extra;
                        }
                        this.error = None;
                        this.connecting = false;
                        if this
                            .selected
                            .as_ref()
                            .is_some_and(|id| this.state.task(id).is_none())
                        {
                            this.selected = None;
                        }
                    }
                    Err(error) => {
                        this.connecting |= matches!(error, ApiError::Unauthorised)
                            || this.state.projects.is_empty();
                        this.error = Some(error.to_string());
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn send(&mut self, commands: Vec<Value>, cx: &mut Context<Self>) {
        let client = self.client.clone();
        let work = cx
            .background_executor()
            .spawn(async move { client.commands(commands) });
        cx.spawn(async move |this, cx| {
            let result = work.await;
            let _ = this.update(cx, |this, cx| {
                if let Err(error) = result {
                    this.error = Some(format!("Not saved. {error}"));
                    this.undo = None;
                }
                this.refresh(cx);
            });
        })
        .detach();
    }

    fn quick_add(&mut self, text: String, window: &mut Window, cx: &mut Context<Self>) {
        self.quick
            .update(cx, |input, cx| input.set_value("", window, cx));
        let client = self.client.clone();
        let sent = text.clone();
        let work = cx
            .background_executor()
            .spawn(async move { client.quick_add(&sent) });
        cx.spawn_in(window, async move |this, cx| {
            let result = work.await;
            let _ = this.update_in(cx, |this, window, cx| {
                if let Err(error) = result {
                    // Give the words back so nothing typed is lost.
                    this.quick
                        .update(cx, |input, cx| input.set_value(text, window, cx));
                    this.error = Some(format!("Not added. {error}"));
                    cx.notify();
                } else {
                    this.refresh(cx);
                }
            });
        })
        .detach();
    }

    /// The task and everything under it, as they are now, for undo.
    fn snapshot(&self, id: &str) -> Vec<(String, Value)> {
        let mut ids = vec![id.to_string()];
        let mut i = 0;
        while i < ids.len() {
            let parent = ids[i].clone();
            ids.extend(
                self.state
                    .tasks
                    .iter()
                    .filter(|(_, t)| t["parentId"] == parent.as_str())
                    .map(|(id, _)| id.clone()),
            );
            i += 1;
        }
        ids.iter()
            .filter_map(|id| Some((id.clone(), self.state.tasks.get(id)?.clone())))
            .collect()
    }

    fn complete(&mut self, task: &Task, cx: &mut Context<Self>) {
        self.undo = Some((
            format!("Completed “{}”", task.title),
            self.snapshot(&task.id),
        ));
        // Show it done at once; the server's answer replaces this.
        if task.due.as_ref().is_none_or(|d| d.repeat.is_none())
            && let Some(record) = self.state.tasks.get_mut(&task.id)
        {
            record["completedAt"] = json!(chrono::Utc::now().to_rfc3339());
        }
        self.send(vec![model::complete(&task.id)], cx);
        cx.notify();
    }

    fn delete(&mut self, id: String, cx: &mut Context<Self>) {
        let Some(task) = self.state.task(&id) else {
            return;
        };
        self.undo = Some((format!("Deleted “{}”", task.title), self.snapshot(&id)));
        self.selected = None;
        self.send(vec![model::remove_task(&id)], cx);
        cx.notify();
    }

    fn undo(&mut self, cx: &mut Context<Self>) {
        if let Some((_, records)) = self.undo.take() {
            self.send(vec![model::restore(&records)], cx);
            cx.notify();
        }
    }

    fn change(&mut self, id: &str, value: Value, cx: &mut Context<Self>) {
        self.send(vec![model::update_task(id, value)], cx);
    }

    fn save_detail(&mut self, cx: &mut Context<Self>) {
        let Some(task) = self.selected.as_ref().and_then(|id| self.state.task(id)) else {
            return;
        };
        let title = self.title.read(cx).value().trim().to_string();
        let notes = self.notes.read(cx).value().to_string();
        let mut value = serde_json::Map::new();
        if !title.is_empty() && title != task.title {
            value.insert("title".into(), json!(title));
        }
        if notes != task.description {
            value.insert("description".into(), json!(notes));
        }
        if !value.is_empty() {
            if let Some(record) = self.state.tasks.get_mut(&task.id) {
                for (key, v) in &value {
                    record[key.as_str()] = v.clone();
                }
            }
            self.change(&task.id, Value::Object(value), cx);
        }
    }

    fn select(&mut self, task: &Task, window: &mut Window, cx: &mut Context<Self>) {
        self.save_detail(cx);
        self.selected = Some(task.id.clone());
        self.title.update(cx, |input, cx| {
            input.set_value(task.title.clone(), window, cx)
        });
        self.notes.update(cx, |input, cx| {
            input.set_value(task.description.clone(), window, cx)
        });
        cx.notify();
    }

    fn show(&mut self, view: View, cx: &mut Context<Self>) {
        self.save_detail(cx);
        self.view = view;
        self.active_label = None;
        self.adding_section = false;
        self.matched.clear();
        self.selected = None;
        self.refresh(cx);
        cx.notify();
    }

    fn show_label(&mut self, label: String, cx: &mut Context<Self>) {
        self.save_detail(cx);
        self.active_label = Some(label);
        self.adding_section = false;
        self.selected = None;
        cx.notify();
    }

    fn save_connection(&mut self, cx: &mut Context<Self>) {
        let config = Config {
            url: self.url.read(cx).value().trim().to_string(),
            token: self.token.read(cx).value().trim().to_string(),
        };
        if let Err(error) = config.save() {
            eprintln!("could not save settings: {error}");
        }
        self.config = config.clone();
        self.client = Client::new(config);
        self.state = State::default();
        self.extra = ExtraState::default();
        self.connect(cx);
        cx.notify();
    }

    fn sidebar_item(
        &self,
        view: View,
        label: String,
        p: Palette,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let active = self.active_label.is_none() && self.view == view;
        let count = self.state.count(&view, today());
        let target = view.clone();
        h_flex()
            .id(SharedString::from(format!("nav-{view:?}")))
            .px_2()
            .h(px(30.))
            .rounded_md()
            .justify_between()
            .cursor_pointer()
            .when(active, |el| {
                el.bg(p.accent_soft)
                    .text_color(p.accent)
                    .font_weight(FontWeight::SEMIBOLD)
            })
            .when(!active, |el| el.hover(|s| s.bg(p.line)))
            .child(div().truncate().child(label))
            .when(count > 0, |el| {
                el.child(div().text_xs().text_color(p.muted).child(count.to_string()))
            })
            .on_click(cx.listener(move |this, _, _, cx| this.show(target.clone(), cx)))
    }

    fn sidebar(&self, p: Palette, cx: &mut Context<Self>) -> impl IntoElement {
        let heading = |text: &'static str| {
            div()
                .px_2()
                .pt_4()
                .pb_1()
                .text_xs()
                .text_color(p.muted)
                .child(text)
        };
        let search_trigger = h_flex()
            .id("nav-search")
            .px_2()
            .mb_1()
            .h(px(30.))
            .rounded_md()
            .justify_between()
            .cursor_pointer()
            .border_1()
            .border_color(if self.search_open { p.accent } else { p.line })
            .bg(if self.search_open {
                p.accent_soft
            } else {
                p.bg
            })
            .text_color(if self.search_open { p.accent } else { p.muted })
            .hover(|s| s.border_color(p.accent))
            .child(div().text_sm().child("Search"))
            .child(div().text_xs().text_color(p.muted).child(SEARCH_HINT))
            .on_click(cx.listener(|this, _, window, cx| this.open_search(window, cx)));

        let mut list = v_flex()
            .id("sidebar")
            .w(px(232.))
            .flex_none()
            .h_full()
            .overflow_y_scroll()
            .bg(p.panel)
            .border_r_1()
            .border_color(p.line)
            .p_2()
            .gap_0p5()
            .child(
                h_flex()
                    .px_2()
                    .pt_1()
                    .pb_3()
                    .gap_2()
                    .items_center()
                    .child(img(brand::MARK_PATH).size(px(26.)).flex_none())
                    .child(
                        div()
                            .text_lg()
                            .font_weight(FontWeight::BOLD)
                            .child("tickumami"),
                    ),
            )
            .child(search_trigger)
            .child(self.sidebar_item(View::Today, "Today".into(), p, cx))
            .child(self.sidebar_item(View::Inbox, "Inbox".into(), p, cx))
            .child(self.sidebar_item(View::Upcoming, "Upcoming".into(), p, cx));
        let projects = self.state.projects_in_order();
        if !projects.is_empty() {
            list = list.child(heading("Projects"));
            for project in projects {
                list =
                    list.child(self.sidebar_item(View::Project(project.id), project.name, p, cx));
            }
        }
        let labels = collect_labels(&self.state, &self.extra.labels);
        if !labels.is_empty() {
            list = list.child(heading("Labels"));
            for label in labels {
                let name = label.name.clone();
                let active = self
                    .active_label
                    .as_deref()
                    .is_some_and(|cur| cur.eq_ignore_ascii_case(&name));
                list = list.child(
                    h_flex()
                        .id(SharedString::from(format!("nav-label-{name}")))
                        .px_2()
                        .h(px(30.))
                        .rounded_md()
                        .justify_between()
                        .cursor_pointer()
                        .when(active, |el| {
                            el.bg(p.accent_soft)
                                .text_color(p.accent)
                                .font_weight(FontWeight::SEMIBOLD)
                        })
                        .when(!active, |el| el.hover(|s| s.bg(p.line)))
                        .child(div().truncate().child(format!("@{name}")))
                        .when(label.open_count > 0, |el| {
                            el.child(
                                div()
                                    .text_xs()
                                    .text_color(p.muted)
                                    .child(label.open_count.to_string()),
                            )
                        })
                        .on_click(
                            cx.listener(move |this, _, _, cx| this.show_label(name.clone(), cx)),
                        ),
                );
            }
        }
        let filters = self.state.filters_in_order();
        if !filters.is_empty() {
            list = list.child(heading("Filters"));
            for filter in filters {
                list = list.child(self.sidebar_item(View::Filter(filter.id), filter.name, p, cx));
            }
        }
        list
    }

    fn search_panel(&self, p: Palette, cx: &mut Context<Self>) -> impl IntoElement {
        let results = self.search_results();
        let hits = flatten_hits(&results, MAX_SEARCH_TASKS);
        let active_idx = if hits.is_empty() {
            None
        } else {
            Some(self.search_index.min(hits.len() - 1))
        };
        let query_empty = self.search_query.trim().is_empty();

        let group_heading = |title: &'static str| {
            div()
                .px_2()
                .pt_2()
                .pb_1()
                .text_xs()
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(p.muted)
                .child(title)
        };

        let mut list = v_flex()
            .id("search-results")
            .max_h(px(300.))
            .overflow_y_scroll()
            .track_scroll(&self.search_scroll)
            .gap_0p5();

        let mut hit_idx = 0usize;

        if !results.projects.is_empty() {
            list = list.child(group_heading("Projects"));
            for project in &results.projects {
                let idx = hit_idx;
                hit_idx += 1;
                let highlighted = active_idx == Some(idx);
                let hit = SearchHit::Project(project.id.clone());
                let count = self.state.count(
                    &if project.inbox {
                        View::Inbox
                    } else {
                        View::Project(project.id.clone())
                    },
                    today(),
                );
                list = list.child(
                    h_flex()
                        .id(SharedString::from(format!("search-proj-{}", project.id)))
                        .px_2()
                        .py_1()
                        .rounded_md()
                        .justify_between()
                        .cursor_pointer()
                        .when(highlighted, |el| {
                            el.bg(p.accent_soft)
                                .text_color(p.accent)
                                .font_weight(FontWeight::SEMIBOLD)
                        })
                        .when(!highlighted, |el| el.hover(|s| s.bg(p.line)))
                        .child(div().truncate().child(format!("# {}", project.name)))
                        .child(div().text_xs().text_color(p.muted).child(count.to_string()))
                        .on_click(cx.listener(move |this, _, window, cx| {
                            this.activate_search_hit(hit.clone(), window, cx)
                        })),
                );
            }
        }

        if !results.labels.is_empty() {
            list = list.child(group_heading("Labels"));
            for label in &results.labels {
                let idx = hit_idx;
                hit_idx += 1;
                let highlighted = active_idx == Some(idx);
                let hit = SearchHit::Label(label.name.clone());
                list = list.child(
                    h_flex()
                        .id(SharedString::from(format!("search-label-{}", label.name)))
                        .px_2()
                        .py_1()
                        .rounded_md()
                        .justify_between()
                        .cursor_pointer()
                        .when(highlighted, |el| {
                            el.bg(p.accent_soft)
                                .text_color(p.accent)
                                .font_weight(FontWeight::SEMIBOLD)
                        })
                        .when(!highlighted, |el| el.hover(|s| s.bg(p.line)))
                        .child(div().truncate().child(format!("@{}", label.name)))
                        .child(
                            div()
                                .text_xs()
                                .text_color(p.muted)
                                .child(label.open_count.to_string()),
                        )
                        .on_click(cx.listener(move |this, _, window, cx| {
                            this.activate_search_hit(hit.clone(), window, cx)
                        })),
                );
            }
        }

        if !results.filters.is_empty() {
            list = list.child(group_heading("Filters"));
            for filter in &results.filters {
                let idx = hit_idx;
                hit_idx += 1;
                let highlighted = active_idx == Some(idx);
                let hit = SearchHit::Filter(filter.id.clone());
                list = list.child(
                    h_flex()
                        .id(SharedString::from(format!("search-filter-{}", filter.id)))
                        .px_2()
                        .py_1()
                        .rounded_md()
                        .justify_between()
                        .cursor_pointer()
                        .when(highlighted, |el| {
                            el.bg(p.accent_soft)
                                .text_color(p.accent)
                                .font_weight(FontWeight::SEMIBOLD)
                        })
                        .when(!highlighted, |el| el.hover(|s| s.bg(p.line)))
                        .child(div().truncate().child(filter.name.clone()))
                        .child(
                            div()
                                .text_xs()
                                .text_color(p.muted)
                                .child(filter.query.clone()),
                        )
                        .on_click(cx.listener(move |this, _, window, cx| {
                            this.activate_search_hit(hit.clone(), window, cx)
                        })),
                );
            }
        }

        if !results.tasks.is_empty() {
            list = list.child(group_heading("Tasks"));
            for task in results.tasks.iter().take(MAX_SEARCH_TASKS) {
                let idx = hit_idx;
                hit_idx += 1;
                let highlighted = active_idx == Some(idx);
                let hit = SearchHit::Task(task.id.clone());
                let done = task.completed_at.is_some();
                let project_name = self
                    .state
                    .projects
                    .get(&task.project_id)
                    .map(|proj| proj.name.clone())
                    .unwrap_or_default();
                let mut right = h_flex().gap_2().text_xs().text_color(p.muted);
                if let Some(due) = &task.due {
                    right = right.child(describe_due(due, today()));
                }
                if !project_name.is_empty() {
                    right = right.child(project_name);
                }
                list = list.child(
                    h_flex()
                        .id(SharedString::from(format!("search-task-{}", task.id)))
                        .px_2()
                        .py_1()
                        .gap_2()
                        .rounded_md()
                        .items_center()
                        .justify_between()
                        .cursor_pointer()
                        .when(highlighted, |el| {
                            el.bg(p.accent_soft)
                                .text_color(p.accent)
                                .font_weight(FontWeight::SEMIBOLD)
                        })
                        .when(!highlighted, |el| el.hover(|s| s.bg(p.line)))
                        .child(
                            h_flex()
                                .flex_1()
                                .min_w_0()
                                .gap_2()
                                .items_center()
                                .child(div().size(px(8.)).flex_none().rounded_full().bg(if done {
                                    p.tick
                                } else {
                                    p.priority(task.priority)
                                }))
                                .child(div().truncate().child(if done {
                                    format!("✓ {}", task.title)
                                } else {
                                    task.title.clone()
                                })),
                        )
                        .child(right)
                        .on_click(cx.listener(move |this, _, window, cx| {
                            this.activate_search_hit(hit.clone(), window, cx)
                        })),
                );
            }
        }

        if !results.commands.is_empty() {
            list = list.child(group_heading("Commands"));
            for command in &results.commands {
                let idx = hit_idx;
                hit_idx += 1;
                let highlighted = active_idx == Some(idx);
                let hit = SearchHit::Command(command.kind);
                list = list.child(
                    h_flex()
                        .id(SharedString::from(format!("search-cmd-{:?}", command.kind)))
                        .px_2()
                        .py_1()
                        .rounded_md()
                        .justify_between()
                        .cursor_pointer()
                        .when(highlighted, |el| {
                            el.bg(p.accent_soft)
                                .text_color(p.accent)
                                .font_weight(FontWeight::SEMIBOLD)
                        })
                        .when(!highlighted, |el| el.hover(|s| s.bg(p.line)))
                        .child(div().truncate().child(command.label))
                        .child(div().text_xs().text_color(p.muted).child(command.shortcut))
                        .on_click(cx.listener(move |this, _, window, cx| {
                            this.activate_search_hit(hit.clone(), window, cx)
                        })),
                );
            }
        }

        let mut recent_bar = h_flex().gap_1().flex_wrap().items_center();
        if query_empty && !self.recent_searches.is_empty() {
            recent_bar = recent_bar.child(div().text_xs().text_color(p.muted).child("Recent:"));
            for (idx, item) in self.recent_searches.iter().enumerate() {
                let text = item.clone();
                recent_bar = recent_bar.child(
                    Button::new(("recent-search", idx))
                        .xsmall()
                        .label(text.clone())
                        .on_click(cx.listener(move |this, _, window, cx| {
                            this.set_search_query(text.clone(), window, cx)
                        })),
                );
            }
        }

        v_flex()
            .id("search-bar")
            .key_context("SearchBar")
            .mx_6()
            .mb_3()
            .p_3()
            .gap_2()
            .rounded_lg()
            .bg(p.panel)
            .border_1()
            .border_color(p.accent)
            .child(
                h_flex()
                    .gap_2()
                    .items_center()
                    .child(div().flex_1().child(Input::new(&self.search_input)))
                    .child(
                        Button::new("search-include-done")
                            .small()
                            .label("Include done")
                            .when(self.search_include_completed, |b| b.primary())
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.search_include_completed = !this.search_include_completed;
                                this.search_index = 0;
                                this.reveal_selected_search_hit();
                                cx.notify();
                            })),
                    )
                    .when(!query_empty && !results.is_empty(), |el| {
                        let count = results.total_count();
                        el.child(div().text_xs().text_color(p.muted).child(if count == 1 {
                            "1 match".to_string()
                        } else {
                            format!("{count} matches")
                        }))
                    })
                    .when(!query_empty, |el| {
                        el.child(
                            Button::new("search-clear")
                                .small()
                                .ghost()
                                .label("Clear")
                                .on_click(cx.listener(|this, _, window, cx| {
                                    this.set_search_query(String::new(), window, cx)
                                })),
                        )
                    })
                    .child(
                        Button::new("search-close")
                            .small()
                            .ghost()
                            .label("Close")
                            .on_click(
                                cx.listener(|this, _, window, cx| this.close_search(window, cx)),
                            ),
                    ),
            )
            .when(query_empty && !self.recent_searches.is_empty(), |el| {
                el.child(recent_bar)
            })
            .when(results.is_empty(), |el| {
                el.child(
                    div()
                        .px_2()
                        .py_3()
                        .text_sm()
                        .text_color(p.muted)
                        .child(format!("No matches for “{}”.", self.search_query.trim())),
                )
            })
            .when(!results.is_empty(), |el| el.child(list))
    }

    fn row(&self, task: Task, p: Palette, cx: &mut Context<Self>) -> impl IntoElement {
        let id = SharedString::from(task.id.clone());
        let selected = self.selected.as_deref() == Some(task.id.as_str());
        let now = today().format("%Y-%m-%d").to_string();
        let ring = p.priority(task.priority);
        let project = match (&self.view, &self.active_label) {
            (View::Project(_), None) => None,
            _ => self
                .state
                .projects
                .get(&task.project_id)
                .map(|project| project.name.clone()),
        };
        let (check, open) = (task.clone(), task.clone());
        let mut meta = h_flex().gap_3().text_xs().text_color(p.muted);
        if let Some(due) = &task.due {
            let color = if due.date < now {
                p.warn
            } else if due.date == now {
                p.ok
            } else {
                p.muted
            };
            meta = meta.child(div().text_color(color).child(describe_due(due, today())));
        }
        for label in &task.labels {
            meta = meta.child(format!("@{label}"));
        }
        if let Some(assignee) = &task.assignee {
            meta = meta.child(format!("+{assignee}"));
        }
        if let Some(project) = project {
            meta = meta.child(div().ml_auto().child(project));
        }
        h_flex()
            .id(id.clone())
            .items_start()
            .gap_3()
            .px_3()
            .py_2()
            .rounded_lg()
            .cursor_pointer()
            .when(selected, |el| el.bg(p.accent_soft))
            .when(!selected, |el| el.hover(|s| s.bg(p.panel)))
            .child(
                // The tick: an empty ring that fills with the accent as you reach for it.
                div()
                    .id(SharedString::from(format!("check-{id}")))
                    .flex()
                    .items_center()
                    .justify_center()
                    .mt_0p5()
                    .size(px(18.))
                    .flex_none()
                    .rounded_full()
                    .border_2()
                    .border_color(ring)
                    .text_size(px(11.))
                    .font_weight(FontWeight::BOLD)
                    .text_color(transparent_black())
                    .hover(|s| {
                        let (bg, border, fg) = p.hover_tick();
                        s.bg(bg).border_color(border).text_color(fg)
                    })
                    .child("✓")
                    .on_click(cx.listener(move |this, _, _, cx| {
                        cx.stop_propagation();
                        this.complete(&check, cx);
                    })),
            )
            .child(
                v_flex()
                    .flex_1()
                    .min_w_0()
                    .child(div().child(task.title.clone()))
                    .child(meta),
            )
            .on_click(cx.listener(move |this, _, window, cx| this.select(&open, window, cx)))
    }

    fn board_card(
        &self,
        task: Task,
        project_board: bool,
        subtasks: (usize, usize),
        p: Palette,
        cx: &mut Context<Self>,
    ) -> impl IntoElement {
        let id = SharedString::from(task.id.clone());
        let selected = self.selected.as_deref() == Some(task.id.as_str());
        let now = today().format("%Y-%m-%d").to_string();
        let ring = p.priority(task.priority);
        let (sub_done, sub_total) = subtasks;
        let first_line = task
            .description
            .lines()
            .find(|line| !line.trim().is_empty())
            .map(str::trim)
            .map(String::from);
        let current_section = board::task_section_id(&self.state, &task.id);
        let prev_section = if project_board {
            board::adjacent_section_id(
                &self.extra.sections,
                &task.project_id,
                current_section.as_deref(),
                -1,
            )
        } else {
            None
        };
        let next_section = if project_board {
            board::adjacent_section_id(
                &self.extra.sections,
                &task.project_id,
                current_section.as_deref(),
                1,
            )
        } else {
            None
        };

        let (check, open) = (task.clone(), task.clone());
        let mut meta = h_flex().gap_2().flex_wrap().text_xs().text_color(p.muted);
        if let Some(due) = &task.due {
            let color = if due.date < now {
                p.warn
            } else if due.date == now {
                p.ok
            } else {
                p.muted
            };
            meta = meta.child(div().text_color(color).child(describe_due(due, today())));
        }
        if sub_total > 0 {
            meta = meta.child(format!("{sub_done}/{sub_total}"));
        }
        for label in &task.labels {
            meta = meta.child(format!("@{label}"));
        }
        if let Some(assignee) = &task.assignee {
            meta = meta.child(format!("+{assignee}"));
        }

        let move_left_id = task.id.clone();
        let move_right_id = task.id.clone();

        v_flex()
            .id(SharedString::from(format!("card-{id}")))
            .p_3()
            .gap_2()
            .rounded_md()
            .border_1()
            .border_color(if selected { p.accent } else { p.line })
            .bg(if selected { p.accent_soft } else { p.bg })
            .cursor_pointer()
            .when(!selected, |el| el.hover(|s| s.border_color(p.accent)))
            .child(
                h_flex()
                    .items_start()
                    .gap_2()
                    .child(
                        div()
                            .id(SharedString::from(format!("card-check-{id}")))
                            .flex()
                            .items_center()
                            .justify_center()
                            .mt_0p5()
                            .size(px(18.))
                            .flex_none()
                            .rounded_full()
                            .border_2()
                            .border_color(ring)
                            .text_size(px(11.))
                            .font_weight(FontWeight::BOLD)
                            .text_color(transparent_black())
                            .hover(|s| s.bg(p.tick).border_color(p.tick).text_color(rgb(0x5b2a57)))
                            .child("✓")
                            .on_click(cx.listener(move |this, _, _, cx| {
                                cx.stop_propagation();
                                this.complete(&check, cx);
                            })),
                    )
                    .child(
                        v_flex()
                            .flex_1()
                            .min_w_0()
                            .gap_1()
                            .child(
                                div()
                                    .font_weight(FontWeight::MEDIUM)
                                    .child(task.title.clone()),
                            )
                            .when_some(first_line, |el, line| {
                                el.child(div().text_xs().text_color(p.muted).truncate().child(line))
                            }),
                    ),
            )
            .child(meta)
            .when(
                selected && (prev_section.is_some() || next_section.is_some()),
                |el| {
                    el.child(
                        h_flex()
                            .gap_1()
                            .justify_end()
                            .when_some(prev_section, |row, target| {
                                let task_id = move_left_id.clone();
                                row.child(
                                    Button::new(SharedString::from(format!("move-left-{id}")))
                                        .xsmall()
                                        .ghost()
                                        .label("← Prev section")
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            cx.stop_propagation();
                                            this.move_task_section(&task_id, target.clone(), cx);
                                        })),
                                )
                            })
                            .when_some(next_section, |row, target| {
                                let task_id = move_right_id.clone();
                                row.child(
                                    Button::new(SharedString::from(format!("move-right-{id}")))
                                        .xsmall()
                                        .ghost()
                                        .label("Next section →")
                                        .on_click(cx.listener(move |this, _, _, cx| {
                                            cx.stop_propagation();
                                            this.move_task_section(&task_id, target.clone(), cx);
                                        })),
                                )
                            }),
                    )
                },
            )
            .on_click(cx.listener(move |this, _, window, cx| this.select(&open, window, cx)))
    }

    fn board(&self, tasks: &[Task], p: Palette, cx: &mut Context<Self>) -> impl IntoElement {
        let project_id = if self.active_label.is_none() {
            board::project_id_for_view(&self.view)
        } else {
            None
        };
        let columns = match project_id {
            Some(pid) => {
                board::group_for_project_board(&self.state, &self.extra.sections, pid, tasks)
            }
            None => board::group_for_multi_project_board(&self.state, &self.extra.sections, tasks),
        };
        let project_board = project_id.is_some();
        let subtask_counts = board::subtask_counts_by_parent(&self.state);

        let mut lane_row = h_flex()
            .id("board-columns")
            .flex_1()
            .min_h_0()
            .overflow_x_scroll()
            .items_start()
            .gap_3()
            .px_6()
            .pb_4();

        if columns.is_empty() {
            let message = if self.search_open && !self.search_query.trim().is_empty() {
                "No tasks match the current search filter."
            } else {
                "Nothing here. Add a task above."
            };
            return lane_row.child(div().py_8().text_color(p.muted).child(message));
        }

        for column in columns {
            let collapsed = if column.section_id.is_some() {
                column.collapsed
            } else {
                self.collapsed_unsectioned.contains(&column.key)
            };
            let count = column.tasks.len();
            let col_toggle = column.clone();
            let col_id = SharedString::from(format!("col-{}", column.key));

            let mut cards = v_flex()
                .id(SharedString::from(format!("col-cards-{}", column.key)))
                .flex_1()
                .min_h_0()
                .overflow_y_scroll()
                .gap_2();

            if column.tasks.is_empty() {
                cards = cards.child(
                    div()
                        .py_3()
                        .text_xs()
                        .text_color(p.muted)
                        .child("No tasks in this section"),
                );
            } else {
                for task in column.tasks {
                    let counts = subtask_counts.get(&task.id).copied().unwrap_or((0, 0));
                    cards = cards.child(self.board_card(task, project_board, counts, p, cx));
                }
            }

            let col_el = v_flex()
                .id(col_id)
                .w(px(288.))
                .flex_none()
                .max_h_full()
                .p_3()
                .gap_2()
                .rounded_lg()
                .bg(p.panel)
                .border_1()
                .border_color(p.line)
                .child(
                    h_flex()
                        .items_center()
                        .justify_between()
                        .gap_2()
                        .child(
                            h_flex()
                                .id(SharedString::from(format!("col-toggle-{}", column.key)))
                                .flex_1()
                                .min_w_0()
                                .items_center()
                                .gap_1()
                                .cursor_pointer()
                                .child(div().text_xs().text_color(p.muted).child(if collapsed {
                                    "▸"
                                } else {
                                    "▾"
                                }))
                                .child(
                                    div()
                                        .font_weight(FontWeight::SEMIBOLD)
                                        .truncate()
                                        .child(column.title.clone()),
                                )
                                .on_click(cx.listener(move |this, _, _, cx| {
                                    this.toggle_column_collapsed(&col_toggle, cx)
                                })),
                        )
                        .child(
                            div()
                                .px_1p5()
                                .py_0p5()
                                .rounded_sm()
                                .bg(p.bg)
                                .text_xs()
                                .text_color(p.muted)
                                .child(count.to_string()),
                        ),
                )
                .when(!column.description.is_empty() && !collapsed, |el| {
                    el.child(
                        div()
                            .text_xs()
                            .text_color(p.muted)
                            .child(column.description.clone()),
                    )
                })
                .when(!collapsed, |el| el.child(cards));

            lane_row = lane_row.child(col_el);
        }

        if project_board {
            let add_col = if self.adding_section {
                v_flex()
                    .w(px(260.))
                    .flex_none()
                    .p_3()
                    .gap_2()
                    .rounded_lg()
                    .bg(p.panel)
                    .border_1()
                    .border_color(p.accent)
                    .child(Input::new(&self.section_input))
                    .child(
                        h_flex()
                            .gap_2()
                            .child(
                                Button::new("add-section-confirm")
                                    .small()
                                    .primary()
                                    .label("Add section")
                                    .on_click(cx.listener(|this, _, window, cx| {
                                        let name =
                                            this.section_input.read(cx).value().trim().to_string();
                                        if !name.is_empty() {
                                            this.create_section(name, window, cx);
                                        }
                                    })),
                            )
                            .child(
                                Button::new("add-section-cancel")
                                    .small()
                                    .ghost()
                                    .label("Cancel")
                                    .on_click(cx.listener(|this, _, window, cx| {
                                        this.adding_section = false;
                                        this.focus.focus(window, cx);
                                        cx.notify();
                                    })),
                            ),
                    )
            } else {
                v_flex().w(px(220.)).flex_none().child(
                    Button::new("add-section-open")
                        .label("+ Add section")
                        .on_click(cx.listener(|this, _, window, cx| {
                            this.adding_section = true;
                            this.section_input
                                .update(cx, |input, cx| input.focus(window, cx));
                            cx.notify();
                        })),
                )
            };
            lane_row = lane_row.child(add_col);
        }

        lane_row
    }

    fn workspace(&self, p: Palette, cx: &mut Context<Self>) -> impl IntoElement {
        let tasks = self.current_tasks();
        let layout = self.current_layout();
        let empty = tasks.is_empty();
        let title = self.current_title();

        let header = h_flex()
            .px_6()
            .pt_5()
            .pb_3()
            .items_center()
            .justify_between()
            .gap_3()
            .child(
                h_flex()
                    .items_center()
                    .gap_2()
                    .min_w_0()
                    .child(
                        div()
                            .text_2xl()
                            .font_weight(FontWeight::BOLD)
                            .truncate()
                            .child(title),
                    )
                    .when(self.active_label.is_some(), |el| {
                        el.child(
                            Button::new("clear-label")
                                .xsmall()
                                .ghost()
                                .label("Clear label")
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.active_label = None;
                                    cx.notify();
                                })),
                        )
                    }),
            )
            .child(
                h_flex()
                    .gap_1()
                    .items_center()
                    .child(
                        Button::new("layout-list")
                            .small()
                            .label("List")
                            .when(layout == Layout::List, |b| b.primary())
                            .on_click(
                                cx.listener(|this, _, _, cx| this.set_layout(Layout::List, cx)),
                            ),
                    )
                    .child(
                        Button::new("layout-board")
                            .small()
                            .label("Board")
                            .when(layout == Layout::Board, |b| b.primary())
                            .on_click(
                                cx.listener(|this, _, _, cx| this.set_layout(Layout::Board, cx)),
                            ),
                    ),
            );

        let mut content = v_flex()
            .flex_1()
            .min_w_0()
            .h_full()
            .child(header)
            .when(self.search_open, |el| el.child(self.search_panel(p, cx)))
            .child(div().px_6().pb_3().child(Input::new(&self.quick).large()));

        match layout {
            Layout::List => {
                let mut rows = v_flex()
                    .id("tasks")
                    .flex_1()
                    .overflow_y_scroll()
                    .px_3()
                    .pb_4()
                    .gap_0p5();
                for task in tasks {
                    rows = rows.child(self.row(task, p, cx));
                }
                if empty {
                    let message = if self.search_open && !self.search_query.trim().is_empty() {
                        "No tasks match the current search filter."
                    } else {
                        "Nothing here. Add a task above."
                    };
                    content = content.child(div().px_6().py_8().text_color(p.muted).child(message));
                }
                content.child(rows)
            }
            Layout::Board => content.child(self.board(&tasks, p, cx)),
        }
    }

    fn detail(&self, task: Task, p: Palette, cx: &mut Context<Self>) -> impl IntoElement {
        let id = task.id.clone();
        let label = |text: &'static str| div().text_xs().text_color(p.muted).child(text);
        let mut priorities = h_flex().gap_1();
        for n in 1..=4u8 {
            let id = id.clone();
            priorities = priorities.child(
                Button::new(("priority", n as usize))
                    .small()
                    .label(format!("P{n}"))
                    .when(task.priority == n, |b| b.primary())
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.change(&id, json!({ "priority": n }), cx)
                    })),
            );
        }
        let mut dates = h_flex().gap_1().flex_wrap();
        for (name, days) in [("Today", 0u64), ("Tomorrow", 1), ("Next week", 7)] {
            let id = id.clone();
            dates = dates.child(Button::new(name).small().label(name).on_click(cx.listener(
                move |this, _, _, cx| {
                    if let Some(record) = this.state.tasks.get(&id) {
                        let value = model::moved_due(record, today(), days);
                        this.change(&id, value, cx);
                    }
                },
            )));
        }
        let clear = id.clone();
        dates = dates.child(
            Button::new("no-date")
                .small()
                .ghost()
                .label("No date")
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.change(&clear, json!({ "due": null }), cx)
                })),
        );

        let project_sections = board::sections_for_project(&self.extra.sections, &task.project_id);
        let current_section = board::task_section_id(&self.state, &task.id);
        let mut section_picker = h_flex().gap_1().flex_wrap();
        if !project_sections.is_empty() {
            let task_id = id.clone();
            section_picker = section_picker.child(
                Button::new("section-none")
                    .small()
                    .label(board::UNSECTIONED_TITLE)
                    .when(current_section.is_none(), |b| b.primary())
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.move_task_section(&task_id, None, cx)
                    })),
            );
            for section in &project_sections {
                let task_id = id.clone();
                let sec_id = section.id.clone();
                let active = current_section.as_deref() == Some(section.id.as_str());
                section_picker = section_picker.child(
                    Button::new(SharedString::from(format!("section-{}", section.id)))
                        .small()
                        .label(section.name.clone())
                        .when(active, |b| b.primary())
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.move_task_section(&task_id, Some(sec_id.clone()), cx)
                        })),
                );
            }
        }

        let remove = id.clone();
        v_flex()
            .id("detail")
            .w(px(320.))
            .flex_none()
            .h_full()
            .overflow_y_scroll()
            .bg(p.panel)
            .border_l_1()
            .border_color(p.line)
            .p_4()
            .gap_3()
            .child(
                h_flex().justify_between().child(label("Task")).child(
                    Button::new("close")
                        .xsmall()
                        .ghost()
                        .label("Close")
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.save_detail(cx);
                            this.selected = None;
                            cx.notify();
                        })),
                ),
            )
            .child(Input::new(&self.title))
            .child(Textarea::new(&self.notes).h(px(140.)))
            .child(label("Due"))
            .when_some(task.due.as_ref(), |el, due| {
                el.child(div().text_sm().child(describe_due(due, today())))
            })
            .child(dates)
            .child(label("Priority"))
            .child(priorities)
            .when(!project_sections.is_empty(), |el| {
                el.child(label("Section")).child(section_picker)
            })
            .child(div().flex_1())
            .child(
                Button::new("delete")
                    .small()
                    .danger()
                    .label("Delete task")
                    .on_click(cx.listener(move |this, _, _, cx| this.delete(remove.clone(), cx))),
            )
    }

    fn connection(&self, p: Palette, cx: &mut Context<Self>) -> impl IntoElement {
        v_flex().flex_1().items_center().justify_center().child(
            v_flex()
                .w(px(380.))
                .gap_2()
                .child(
                    div()
                        .flex()
                        .justify_center()
                        .child(img(brand::MARK_PATH).size(px(64.)).flex_none()),
                )
                .child(
                    div()
                        .text_xl()
                        .font_weight(FontWeight::BOLD)
                        .child("Connect to your server"),
                )
                .when_some(self.error.clone(), |el, error| {
                    el.child(div().text_sm().text_color(p.warn).child(error))
                })
                .child(div().text_xs().text_color(p.muted).child("Server address"))
                .child(Input::new(&self.url))
                .child(div().text_xs().text_color(p.muted).child("Token"))
                .child(Input::new(&self.token))
                .child(
                    Button::new("connect")
                        .primary()
                        .label("Connect")
                        .on_click(cx.listener(|this, _, _, cx| this.save_connection(cx))),
                ),
        )
    }
}

impl Render for Main {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let p = Palette::for_window(window);
        let task = self.selected.as_ref().and_then(|id| self.state.task(id));
        let body = if self.connecting {
            h_flex().flex_1().min_h_0().child(self.connection(p, cx))
        } else {
            h_flex()
                .flex_1()
                .min_h_0()
                .child(self.sidebar(p, cx))
                .child(self.workspace(p, cx))
                .when_some(task, |el, task| el.child(self.detail(task, p, cx)))
        };
        let bar = |color: Hsla| {
            h_flex()
                .px_4()
                .py_2()
                .gap_3()
                .border_t_1()
                .border_color(p.line)
                .bg(p.panel)
                .text_sm()
                .text_color(color)
        };

        v_flex()
            .size_full()
            .key_context("Main")
            .bg(p.bg)
            .text_color(p.fg)
            .text_size(px(14.))
            .track_focus(&self.focus)
            .on_action(
                cx.listener(|this, _: &NewTask, window, cx| this.focus_quick_add(window, cx)),
            )
            .on_action(
                cx.listener(|this, _: &FocusSearch, window, cx| this.open_search(window, cx)),
            )
            .on_action(cx.listener(|this, _: &SearchNext, _, cx| this.step_search(1, cx)))
            .on_action(cx.listener(|this, _: &SearchPrev, _, cx| this.step_search(-1, cx)))
            .on_action(cx.listener(|this, _: &ToggleBoard, _, cx| this.toggle_layout(cx)))
            .on_action(cx.listener(|this, _: &ShowToday, _, cx| this.show(View::Today, cx)))
            .on_action(cx.listener(|this, _: &ShowInbox, _, cx| this.show(View::Inbox, cx)))
            .on_action(cx.listener(|this, _: &ShowUpcoming, _, cx| this.show(View::Upcoming, cx)))
            .on_action(cx.listener(|this, _: &Refresh, _, cx| this.refresh(cx)))
            .on_action(cx.listener(|this, _: &CloseDetail, window, cx| {
                if this.search_open {
                    this.close_search(window, cx);
                } else if this.adding_section {
                    this.adding_section = false;
                    this.focus.focus(window, cx);
                    cx.notify();
                } else {
                    this.save_detail(cx);
                    this.selected = None;
                    this.focus.focus(window, cx);
                    cx.notify();
                }
            }))
            // Draws the traffic-light space on macOS and the caption buttons on Windows.
            .child(
                TitleBar::new().child(
                    div()
                        .text_sm()
                        .font_weight(FontWeight::SEMIBOLD)
                        .child("tickumami"),
                ),
            )
            .child(body)
            .when_some(self.undo.as_ref().map(|u| u.0.clone()), |el, message| {
                el.child(
                    bar(p.fg)
                        .child(div().flex_1().truncate().child(message))
                        .child(
                            Button::new("undo")
                                .small()
                                .primary()
                                .label("Undo")
                                .on_click(cx.listener(|this, _, _, cx| this.undo(cx))),
                        )
                        .child(
                            Button::new("dismiss")
                                .small()
                                .ghost()
                                .label("Dismiss")
                                .on_click(cx.listener(|this, _, _, cx| {
                                    this.undo = None;
                                    cx.notify();
                                })),
                        ),
                )
            })
            .when_some(
                self.error.clone().filter(|_| !self.connecting),
                |el, error| el.child(bar(p.warn).child(error)),
            )
    }
}
