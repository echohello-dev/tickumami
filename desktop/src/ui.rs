//! The window: sidebar, task list and task detail.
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
use crate::brand;
use crate::model::{self, State, Task, View, describe_due};
use crate::theme::{self, Palette};
use crate::{CloseDetail, NewTask, Refresh, ShowInbox, ShowToday, ShowUpcoming};

pub struct Main {
    client: Client,
    state: State,
    view: View,
    /// Task ids the server matched for the saved filter being shown.
    matched: Vec<String>,
    selected: Option<String>,
    quick: Entity<InputState>,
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
        let mut this = Self {
            client: Client::new(config),
            state: State::default(),
            view: View::Today,
            matched: Vec::new(),
            selected: None,
            quick,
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
            Ok::<_, ApiError>((state, matched))
        });
        cx.spawn(async move |this, cx| {
            let result = work.await;
            let _ = this.update(cx, |this, cx| {
                match result {
                    Ok((state, matched)) => {
                        this.state = state;
                        this.matched = matched;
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
        self.matched.clear();
        self.selected = None;
        self.refresh(cx);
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
        self.client = Client::new(config);
        self.state = State::default();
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
        let active = self.view == view;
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
        let filters = self.state.filters_in_order();
        if !filters.is_empty() {
            list = list.child(heading("Filters"));
            for filter in filters {
                list = list.child(self.sidebar_item(View::Filter(filter.id), filter.name, p, cx));
            }
        }
        list
    }

    fn row(&self, task: Task, p: Palette, cx: &mut Context<Self>) -> impl IntoElement {
        let id = SharedString::from(task.id.clone());
        let selected = self.selected.as_deref() == Some(task.id.as_str());
        let now = today().format("%Y-%m-%d").to_string();
        let ring = p.priority(task.priority);
        let project = match self.view {
            View::Project(_) => None,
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
                // The tick: an empty ring that fills with yuzu as you reach for it.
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
                    .hover(|s| s.bg(p.tick).border_color(p.tick).text_color(p.on_accent))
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

    fn list(&self, p: Palette, cx: &mut Context<Self>) -> impl IntoElement {
        let tasks = self.state.tasks_for(&self.view, today(), &self.matched);
        let empty = tasks.is_empty();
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
        v_flex()
            .flex_1()
            .min_w_0()
            .h_full()
            .child(
                div()
                    .px_6()
                    .pt_5()
                    .pb_3()
                    .text_2xl()
                    .font_weight(FontWeight::BOLD)
                    .child(self.state.title_of(&self.view)),
            )
            .child(div().px_6().pb_3().child(Input::new(&self.quick).large()))
            .when(empty, |el| {
                el.child(
                    div()
                        .px_6()
                        .py_8()
                        .text_color(p.muted)
                        .child("Nothing here. Add a task above."),
                )
            })
            .child(rows)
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
                .child(self.list(p, cx))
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
            .bg(p.bg)
            .text_color(p.fg)
            .text_size(px(14.))
            .track_focus(&self.focus)
            .on_action(
                cx.listener(|this, _: &NewTask, window, cx| this.focus_quick_add(window, cx)),
            )
            .on_action(cx.listener(|this, _: &ShowToday, _, cx| this.show(View::Today, cx)))
            .on_action(cx.listener(|this, _: &ShowInbox, _, cx| this.show(View::Inbox, cx)))
            .on_action(cx.listener(|this, _: &ShowUpcoming, _, cx| this.show(View::Upcoming, cx)))
            .on_action(cx.listener(|this, _: &Refresh, _, cx| this.refresh(cx)))
            .on_action(cx.listener(|this, _: &CloseDetail, window, cx| {
                this.save_detail(cx);
                this.selected = None;
                this.focus.focus(window, cx);
                cx.notify();
            }))
            // Draws the traffic-light space on macOS and the caption buttons on Windows.
            .child(
                TitleBar::new().child(
                    h_flex()
                        .items_center()
                        .gap_2()
                        .child(img(brand::MARK_PATH).size(px(18.)).flex_none())
                        .child(
                            div()
                                .text_sm()
                                .font_weight(FontWeight::SEMIBOLD)
                                .child("tickumami"),
                        ),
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
