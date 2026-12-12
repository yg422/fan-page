import { Account, Client } from 'https://cdn.jsdelivr.net/npm/appwrite@29.0.0/+esm'

const config = window.FAN_CHAT_CONFIG
const client = new Client()
  .setEndpoint(config.endpoint)
  .setProject(config.projectId)
const account = new Account(client)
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
let refreshTimer

async function inboxRequest(action, values = {}) {
  let jwt
  try {
    ({ jwt } = await account.createJWT())
  } catch (error) {
    throw new Error(`Could not get an Appwrite sign-in token: ${error.message}`)
  }

  let response
  try {
    response = await fetch('/.netlify/functions/admin-inbox', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${jwt}`
      },
      body: JSON.stringify({ action, ...values })
    })
  } catch (error) {
    throw new Error(`Could not reach the Netlify inbox function. Check that it was deployed: ${error.message}`)
  }

  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error || `Inbox request failed (${response.status}).`)
  return result
}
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
  const result = await inboxRequest('messages', { threadId: activeThread })
  renderMessages(result.rows)
}

async function openThread(row) {
  activeThread = row.$id
  document.querySelector('#thread-title').textContent = row.displayName || 'Visitor conversation'
  threadList.querySelectorAll('.thread-item').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.threadId === activeThread)
  })
  replyInput.disabled = false
  replyButton.disabled = false
  await loadMessages()
}

async function loadThreads() {
  const result = await inboxRequest('threads')
  threadList.replaceChildren()
  if (result.rows.length === 0) {
    const empty = document.createElement('p')
    empty.className = 'thread-empty'
    empty.textContent = 'No conversations yet. Visitor messages will appear here.'
    threadList.append(empty)
    activeThread = null
    replyInput.disabled = true
    replyButton.disabled = true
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

  const activeRow = result.rows.find((row) => row.$id === activeThread)
  if (activeRow) {
    threadList.querySelector(`[data-thread-id="${activeThread}"]`)?.classList.add('is-active')
  } else {
    await openThread(result.rows[0])
  }
}

async function openInbox() {
  try {
    await loadThreads()
    loginPanel.hidden = true
    inboxPanel.hidden = false
    window.clearInterval(refreshTimer)
    refreshTimer = window.setInterval(() => {
      loadThreads().catch(showError)
      loadMessages().catch(showError)
    }, 10000)
  } catch (error) {
    showError(error)
  }
}

account.get().then(() => openInbox()).catch(() => {})

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  loginStatus.textContent = 'Signing in…'

  try {
    try {
      await account.deleteSession({ sessionId: 'current' })
    } catch {
      // No active session to clear.
    }

    await account.createEmailPasswordSession({
      email: document.querySelector('#admin-email').value.trim(),
      password: document.querySelector('#admin-password').value
    })

    await openInbox()
  } catch (error) {
    showError(error)
  }
})
refreshThreadsButton?.addEventListener('click', () => {
  inboxStatus.textContent = 'Refreshing conversations…'
  loadThreads().then(() => { inboxStatus.textContent = '' }).catch(showError)
})

replyForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const replyStatus = document.querySelector('#reply-status')
  if (!activeThread) {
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
    await inboxRequest('reply', { threadId: activeThread, body })
    replyInput.value = ''
    await loadMessages()
    replyStatus.textContent = 'Reply sent.'
  } catch (error) {
    replyStatus.textContent = 'Could not send reply: ' + error.message
  } finally {
    replyButton.disabled = false
  }
})

document.querySelector('#sign-out')?.addEventListener('click', async () => {
  window.clearInterval(refreshTimer)
  await account.deleteSession({ sessionId: 'current' })
  inboxPanel.hidden = true
  loginPanel.hidden = false
  activeThread = null
})
