export type ID = string
export type Priority = 1 | 2 | 3 | 4 // 1 is most urgent, 4 is none
export type Layout = 'list' | 'board' | 'calendar' | 'table'
export type SortKey = 'manual' | 'date' | 'priority' | 'title' | 'created'
export type GroupKey = 'none' | 'date' | 'priority' | 'label' | 'project'

export interface Due {
  date: string // YYYY-MM-DD
  time?: string | null // HH:mm, floating unless tz is set
  tz?: string | null
  repeat?: string | null // plain-language rule, e.g. "every 2 weeks"
}

export interface Task {
  id: ID
  title: string
  description: string
  projectId: ID
  sectionId: ID | null
  parentId: ID | null
  priority: Priority
  labels: string[]
  due: Due | null
  deadline: string | null
  duration: number | null // minutes
  order: number
  createdAt: string
  completedAt: string | null
  uncompletable: boolean
  collapsed: boolean
  assignee: string | null
}

export interface Project {
  id: ID
  name: string
  color: string
  icon: string
  description: string
  parentId: ID | null
  order: number
  favorite: boolean
  archived: boolean
  inbox: boolean
  layout: Layout
  sort: SortKey
  group: GroupKey
  showCompleted: boolean
}

export interface Section { id: ID; projectId: ID; name: string; description: string; order: number; collapsed: boolean }
export interface Label { id: ID; name: string; color: string; order: number; favorite: boolean }
export interface Filter { id: ID; name: string; query: string; color: string; order: number; favorite: boolean }
export interface Attachment { name: string; url: string; type: string; size: number }
export interface Comment { id: ID; taskId: ID | null; projectId: ID | null; body: string; createdAt: string; attachment: Attachment | null }
export interface Reminder { id: ID; taskId: ID; minutesBefore: number | null; at: string | null; urgent: boolean }
export interface Template { id: ID; name: string; csv: string }
export interface Activity { id: ID; at: string; actor: string; action: string; title: string; taskId: ID | null; projectId: ID | null }

export interface Settings {
  id: ID
  theme: 'system' | 'light' | 'dark'
  weekStart: number // 0 Sunday .. 6 Saturday
  dailyGoal: number
  weeklyGoal: number
  home: string // view route, e.g. "today"
  smartDates: boolean
  webhooks: string[]
  hidden: string[] // sidebar entries the user switched off
}

export interface Entities {
  projects: Project
  sections: Section
  tasks: Task
  labels: Label
  filters: Filter
  comments: Comment
  reminders: Reminder
  templates: Template
  activity: Activity
  settings: Settings
}
export type Kind = keyof Entities
export type State = { [K in Kind]: Record<ID, Entities[K]> }

export interface Change { kind: Kind; id: ID; value: Entities[Kind] | null }

export const KINDS: Kind[] = ['projects', 'sections', 'tasks', 'labels', 'filters', 'comments', 'reminders', 'templates', 'activity', 'settings']
export const INBOX = 'inbox'
export const COLORS = ['plum', 'miso', 'nori', 'yuzu', 'shiso', 'sesame', 'chili', 'sea'] as const
