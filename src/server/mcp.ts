// A minimal MCP server over stdio so AI assistants can work with tickumami.
import { createInterface } from 'node:readline'
import { add, quickAddCommands, remove, taskCommand, update } from '../core/actions.ts'
import { COLORS } from '../core/types.ts'
import { client } from './client.ts'

const api = client()
const str = { type: 'string' }
const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []) => ({ name, description, inputSchema: { type: 'object', properties, required } })

const TOOLS = [
  tool('list_tasks', 'List open tasks matching a filter query, e.g. "today | overdue", "#Work & p1", "@errand". Default: all.', { filter: str }),
  tool('list_projects', 'List projects and their sections.', {}),
  tool('add_task', 'Add a task from one line. Understands dates, "every ...", #Project, /Section, @label, p1-p4, {deadline}, "for 30m".', { text: str, description: str }, ['text']),
  tool('update_task', 'Change fields of a task.', { id: str, title: str, description: str, priority: { type: 'integer', minimum: 1, maximum: 4 }, labels: { type: 'array', items: str }, due_date: str, projectId: str, sectionId: str }, ['id']),
  tool('complete_task', 'Complete a task. A repeating task moves to its next date.', { id: str }, ['id']),
  tool('reopen_task', 'Reopen a completed task.', { id: str }, ['id']),
  tool('delete_task', 'Delete a task and its sub-tasks. Cannot be undone from here.', { id: str }, ['id']),
  tool('add_project', 'Create a project.', { name: str, parentId: str }, ['name']),
  tool('add_comment', 'Comment on a task.', { taskId: str, body: str }, ['taskId', 'body']),
]

async function run(name: string, args: Record<string, any>): Promise<unknown> {
  if (name === 'list_tasks') return api.call(`/api/tasks?filter=${encodeURIComponent(args.filter ?? '')}`)
  const state = await api.state()
  if (name === 'list_projects') return Object.values(state.projects).map((p) => ({ id: p.id, name: p.name, parentId: p.parentId, sections: Object.values(state.sections).filter((s) => s.projectId === p.id).map((s) => ({ id: s.id, name: s.name })) }))
  if (name === 'add_project') {
    const cmd = add('projects', { name: args.name, parentId: args.parentId ?? null, color: COLORS[0] }, 'agent')
    await api.send([cmd])
    return { id: cmd.id }
  }
  if (name === 'add_task') {
    const { commands, taskId } = quickAddCommands(state, args.text, { actor: 'agent', description: args.description })
    await api.send(commands)
    return (await api.state()).tasks[taskId]
  }
  const id = args.id ?? args.taskId
  if (!state.tasks[id]) throw new Error(`No task with id ${id}`)
  if (name === 'add_comment') {
    await api.send([add('comments', { taskId: id, body: args.body }, 'agent')])
    return { ok: true }
  }
  if (name === 'update_task') {
    const { id: _, due_date, ...rest } = args
    const value = { ...rest, ...(due_date !== undefined ? { due: due_date ? { ...state.tasks[id].due, date: due_date } : null } : {}) }
    await api.send([{ ...update('tasks', id, value), actor: 'agent' }])
  } else if (name === 'complete_task' || name === 'reopen_task') await api.send([{ ...taskCommand(name === 'complete_task' ? 'complete' : 'reopen', id), actor: 'agent' }])
  else if (name === 'delete_task') await api.send([{ ...remove('tasks', id), actor: 'agent' }])
  else throw new Error(`Unknown tool ${name}`)
  return (await api.state()).tasks[id] ?? { deleted: id }
}

const reply = (id: unknown, payload: object) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\n')

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue
  let msg: any
  try {
    msg = JSON.parse(line)
  } catch {
    reply(null, { error: { code: -32700, message: 'Parse error' } })
    continue
  }
  if (msg.id === undefined) continue // notification
  if (msg.method === 'initialize') reply(msg.id, { result: { protocolVersion: msg.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'tickumami', version: '0.1.0' } } })
  else if (msg.method === 'ping') reply(msg.id, { result: {} })
  else if (msg.method === 'tools/list') reply(msg.id, { result: { tools: TOOLS } })
  else if (msg.method === 'tools/call') {
    try {
      const out = await run(msg.params.name, msg.params.arguments ?? {})
      reply(msg.id, { result: { content: [{ type: 'text', text: JSON.stringify(out) }] } })
    } catch (error) {
      reply(msg.id, { result: { content: [{ type: 'text', text: (error as Error).message }], isError: true } })
    }
  } else reply(msg.id, { error: { code: -32601, message: 'Method not found' } })
}
