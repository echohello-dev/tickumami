# tickumami design

Written while building, under the instruction to add all functionality without stopping for
questions. The choices below are proposals that have not been separately approved.

## Intent

A personal task manager that covers what Todoist does and can be changed to suit its owner.
The specific complaints about Todoist are still open (issue #1) and override parity.

## Decisions

| Choice | Picked | Why | Alternative |
|---|---|---|---|
| Users | One person, one access token | No account system needed to be useful | Accounts and sharing (#23) |
| Server | Node 24+ with built-in SQLite, no framework | One process, one file to back up | Hosted database |
| Core | Shared TypeScript; every write is a command | Same behaviour online, offline and for undo | Separate client and server logic |
| Client | React web app, installable (PWA) | One codebase for web, desktop and phone | Native apps per platform |
| Desktop extras | Thin Electron shell | Global shortcut and menu bar need native code | Tauri |
| Agents | HTTP API plus MCP server | Tasks here are often written by AI agents | API only |

## How data moves

The browser applies a command locally, queues it, and posts it. The server applies the same
reducer inside a transaction and remembers command ids, so resending is harmless. Server-sent
events tell other windows to refetch. Edits to the same field are last-write-wins.

## Limits of this approach

- The whole dataset is held in memory and sent to each client. Fine for thousands of tasks.
- Reminders and notifications fire only while the app is open.
- Date-only and floating-time semantics use the device's local time.

## Clean room

Behaviour was taken from public help pages and ordinary use of the app. The importer uses the
documented Todoist API. No bundles, assets or private APIs were inspected or copied.
