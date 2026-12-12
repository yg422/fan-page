import { Client, Account, TablesDB, ID, Permission, Role, Query, Realtime, Channel } from 'https://cdn.jsdelivr.net/npm/appwrite@29.0.0/+esm'
const cfg = window.FAN_CHAT_CONFIG
const client = new Client().setEndpoint(cfg.endpoint).setProject(cfg.projectId)
const account = new Account(client)
const db = new TablesDB(client)
const realtime = new Realtime(client)
const loginForm = document.querySelector('#sign-in-form')
const loginStatus = document.querySelector('#sign-in-status')
const loginPanel = document.querySelector('#sign-in-panel')
const inboxPanel = document.querySelector('#inbox-panel')
const threadList = document.querySelector('#thread-list')
const inboxStatus = document.querySelector('#inbox-status')
const refreshThreadsButton = document.querySelector('#refresh-threads')
const transcript = document.querySelector('#thread-messages')
const replyForm = document.querySelector('#reply-form')
const replyInput = document.querySelector('#reply-message')
const replyButton = replyForm.querySelector('button')
let activeThread = null
let activeVisitorId = null
let threadsSub
let messagesSub
let refreshTimer
const replyPermissions = (visitorId) => [Permission.read(Role.user(visitorId))]
function showError(error) {
  const message = error?.message || 'Could not load the inbox.'
  loginStatus.textContent = message
  if (inboxStatus) inboxStatus.textContent = message
}
function renderMessages(rows) {
  transcript.replaceChildren()
  rows.forEach((row) => {
    const item = document.createElement('p')
    item.className = `chat-message chat-${row.sender}`
    item.textContent = row.body
    transcript.append(item)
  })
  transcript.scrollTop = transcript.scrollHeight
}
async function loadMessages() {
  if (!activeThread) return
  const result = await db.listRows({
    databaseId: cfg.databaseId,
    tableId: cfg.messagesTableId,
    queries: [Query.equal('threadId', [activeThread]), Query.orderAsc('$createdAt'), Query.limit(100)]
  })
  renderMessages(result.rows)
}
async function openThread(row) {
  activeThread = row.$id
  activeVisitorId = row.visitorUserId
  document.querySelector('#thread-title').textContent = row.displayName || 'Visitor conversation'
  threadList.querySelectorAll('.thread-item').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.threadId === activeThread)
  })
  replyInput.disabled = false
  replyButton.disabled = false
  await loadMessages()
}
async function loadThreads() {
  const result = await db.listRows({
    databaseId: cfg.databaseId,
    tableId: cfg.threadsTableId,
    queries: [Query.orderDesc('$createdAt'), Query.limit(100)]
  })

  threadList.replaceChildren()
  if (result.rows.length === 0) {
    const empty = document.createElement('p')
    empty.className = 'thread-empty'
    empty.textContent = 'No conversations yet. Visitor messages will appear here.'
    threadList.append(empty)
    return
  }

  result.rows.forEach((row) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'thread-item'
    button.dataset.threadId = row.$id
    button.classList.toggle('is-active', row.$id === activeThread)

    const name = document.createElement('span')
    name.className = 'thread-name'
    name.textContent = row.displayName || 'Visitor'

    const date = document.createElement('small')
    date.className = 'thread-date'
    date.textContent = new Date(row.$createdAt).toLocaleString()

    button.append(name, date)
    button.addEventListener('click', () => openThread(row).catch(showError))
    threadList.append(button)
  })

  if (!activeThread) await openThread(result.rows[0])
}
async function openInbox() {
  try {
    await loadThreads()
    loginPanel.hidden = true
    inboxPanel.hidden = false
    window.clearInterval(refreshTimer)
    refreshTimer = window.setInterval(() => loadThreads().catch(showError), 10000)
    threadsSub = await realtime.subscribe(
      Channel.tablesdb(cfg.databaseId).table(cfg.threadsTableId).row(),
      () => loadThreads().catch(showError)
    )
    messagesSub = await realtime.subscribe(
      Channel.tablesdb(cfg.databaseId).table(cfg.messagesTableId).row(),
      () => loadMessages().catch(showError)
    )
  } catch (error) {
    showError(error)
  }
}
account.get().then(() => openInbox()).catch(() => {})
loginForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  loginStatus.textContent = 'Signing in…'
  try {
    await account.createEmailPasswordSession({
      email: document.querySelector('#admin-email').value.trim(),
      password: document.querySelector('#admin-password').value
    })
    await openInbox()
  } catch (error) {
    showError(error)
  }
})
replyForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const replyStatus = document.querySelector('#reply-status')
  if (!activeThread || !activeVisitorId) {
    replyStatus.textContent = 'Select a conversation before replying.'
    return
  }
  const body = replyInput.value.trim()
  if (!body) {
    replyStatus.textContent = 'Type a reply first.'
    return
  }
  replyButton.disabled = true
  replyStatus.textContent = 'Sending reply…'
  try {
    await db.createRow({
      databaseId: cfg.databaseId,
      tableId: cfg.messagesTableId,
      rowId: ID.unique(),
      data: { threadId: activeThread, visitorUserId: activeVisitorId, sender: 'admin', body },
      permissions: replyPermissions(activeVisitorId)
    })
    replyInput.value = ''
    await loadMessages()
    replyStatus.textContent = 'Reply sent.'
  } catch (error) {
    replyStatus.textContent = 'Could not send reply: ' + error.message
  } finally {
    replyButton.disabled = false
  }
})
refreshThreadsButton?.addEventListener('click', () => {
  inboxStatus.textContent = 'Refreshing conversations…'
  loadThreads().then(() => { inboxStatus.textContent = '' }).catch(showError)
})
document.querySelector('#sign-out')?.addEventListener('click', async () => {
  window.clearInterval(refreshTimer)
  await threadsSub?.unsubscribe()
  await messagesSub?.unsubscribe()
  await account.deleteSession({ sessionId: 'current' })
  inboxPanel.hidden = true
  loginPanel.hidden = false
  activeThread = null
})