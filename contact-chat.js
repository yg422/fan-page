import {
  Channel,
  Client,
  ID,
  Permission,
  Query,
  Realtime,
  Role,
  TablesDB,
  Account
} from 'https://cdn.jsdelivr.net/npm/appwrite@29.0.0/+esm'

const config = window.FAN_CHAT_CONFIG
const client = new Client()
  .setEndpoint(config.endpoint)
  .setProject(config.projectId)

const account = new Account(client)
const database = new TablesDB(client)
const realtime = new Realtime(client)
const form = document.querySelector('#chat-form')
const transcript = document.querySelector('#chat-transcript')
const status = document.querySelector('#chat-status')
const nameGroup = document.querySelector('#chat-name-group')
const nameInput = document.querySelector('#chat-name')

let visitor = null
let visitorName = localStorage.getItem('fan-chat-name')?.trim() || ''
let threadId = localStorage.getItem('fan-chat-thread')
let subscription = null

if (visitorName) {
  nameInput.required = false
  nameInput.value = visitorName
  nameGroup.hidden = true
}

function rowPermissions(userId) {
  return [Permission.read(Role.user(userId))]
}

function rememberName(name) {
  visitorName = name.trim()
  if (!visitorName) return

  localStorage.setItem('fan-chat-name', visitorName)
  nameInput.required = false
  nameInput.value = visitorName
  nameGroup.hidden = true
}

nameInput.addEventListener('blur', () => {
  const name = nameInput.value.trim()
  if (name) rememberName(name)
})

function renderMessages(rows) {
  transcript.replaceChildren()

  rows.forEach((row) => {
    const message = document.createElement('p')
    message.className = `chat-message chat-${row.sender}`
    message.textContent = row.body
    transcript.append(message)
  })

  transcript.scrollTop = transcript.scrollHeight
}

async function loadMessages() {
  if (!visitor || !threadId) return

  const result = await database.listRows({
    databaseId: config.databaseId,
    tableId: config.messagesTableId,
    queries: [
      Query.equal('threadId', [threadId]),
      Query.orderAsc('$createdAt'),
      Query.limit(100)
    ]
  })

  renderMessages(result.rows)
}

async function initializeChat() {
  try {
    visitor = await account.get()
  } catch {
    await account.createAnonymousSession()
    visitor = await account.get()
  }

  if (!threadId) return

  if (!visitorName) {
    try {
      const thread = await database.getRow({
        databaseId: config.databaseId,
        tableId: config.threadsTableId,
        rowId: threadId
      })
      if (thread.displayName && thread.displayName !== 'Visitor') {
        rememberName(thread.displayName)
      }
    } catch {
      // Keep the name field available if an older thread has no readable name.
    }
  }

  await loadMessages()
  subscription = await realtime.subscribe(
    Channel.tablesdb(config.databaseId)
      .table(config.messagesTableId)
      .row(),
    () => loadMessages().catch((error) => {
      status.textContent = `Could not refresh messages: ${error.message}`
    })
  )
}

initializeChat().catch((error) => {
  status.textContent = `Chat setup: ${error.message}`
})

form.addEventListener('submit', async (event) => {
  event.preventDefault()

  const button = form.querySelector('button')
  const body = document.querySelector('#chat-message').value.trim()
  const enteredName = nameInput.value.trim()
  if (!body || !visitor) return

  if (!visitorName && !enteredName) {
    status.textContent = 'Please enter your name before sending a message.'
    nameInput.focus()
    return
  }

  if (!visitorName) rememberName(enteredName)

  button.disabled = true
  status.textContent = 'Sending…'

  try {
    if (!threadId) {
      const thread = await database.createRow({
        databaseId: config.databaseId,
        tableId: config.threadsTableId,
        rowId: ID.unique(),
        data: {
          displayName: visitorName,
          visitorUserId: visitor.$id,
          status: 'open'
        },
        permissions: rowPermissions(visitor.$id)
      })

      threadId = thread.$id
      localStorage.setItem('fan-chat-thread', threadId)
      subscription = await realtime.subscribe(
        Channel.tablesdb(config.databaseId)
          .table(config.messagesTableId)
          .row(),
        () => loadMessages().catch((error) => {
          status.textContent = `Could not refresh messages: ${error.message}`
        })
      )
    }

    await database.createRow({
      databaseId: config.databaseId,
      tableId: config.messagesTableId,
      rowId: ID.unique(),
      data: {
        threadId,
        visitorUserId: visitor.$id,
        sender: 'visitor',
        body
      },
      permissions: rowPermissions(visitor.$id)
    })

    document.querySelector('#chat-message').value = ''
    await loadMessages()
    status.textContent = 'Sent. Replies will appear here.'
  } catch (error) {
    status.textContent = `Could not send: ${error.message}`
  } finally {
    button.disabled = false
  }
})

window.addEventListener('pagehide', () => subscription?.unsubscribe())