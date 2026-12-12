const ENDPOINT = 'https://nyc.cloud.appwrite.io/v1'
const PROJECT_ID = '6b1c00b00039a0c7250f'
const DATABASE_ID = '6b1c0915003ceb556854'
const THREADS_TABLE_ID = '6b1c09320015dd286dd4'
const MESSAGES_TABLE_ID = '6b1c0975000456f79c82'

function send(statusCode, data) {
  return {
    statusCode,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    },
    body: JSON.stringify(data)
  }
}

function rowsUrl(tableId, queries = []) {
  const url = new URL(`${ENDPOINT}/tablesdb/${DATABASE_ID}/tables/${tableId}/rows`)
  for (const query of queries) {
  const appwriteQuery = { ...query }

  if (appwriteQuery.column) {
    appwriteQuery.attribute = appwriteQuery.column
    delete appwriteQuery.column
  }

  url.searchParams.append('queries[]', JSON.stringify(appwriteQuery))
}
  return url
}

async function appwriteRequest(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      'X-Appwrite-Project': PROJECT_ID,
      'X-Appwrite-Key': process.env.APPWRITE_API_KEY,
      'content-type': 'application/json',
      ...(options.headers || {})
    }
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(result.message || `Appwrite request failed (${response.status}).`)
  }
  return result
}

async function listRows(tableId, filters = []) {
  const rows = []
  for (let offset = 0; offset < 10000; offset += 100) {
    const url = rowsUrl(tableId, [
      ...filters,
      { method: 'limit', values: [100] },
      { method: 'offset', values: [offset] }
    ])
    const page = await appwriteRequest(url)
    rows.push(...page.rows)
    if (page.rows.length < 100) break
  }
  return rows
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return send(405, { error: 'Use POST for inbox actions.' })

  const apiKey = process.env.APPWRITE_API_KEY
  const adminUserId = process.env.APPWRITE_ADMIN_USER_ID
  if (!apiKey || !adminUserId) {
    return send(500, { error: 'Netlify is missing APPWRITE_API_KEY or APPWRITE_ADMIN_USER_ID.' })
  }

  const authorization = event.headers.authorization || event.headers.Authorization || event.headers.AUTHORIZATION
  const jwt = authorization?.replace(/^Bearer\s+/i, '')
  if (!jwt) return send(401, { error: 'Sign in to the admin inbox again.' })

  try {
    const accountResponse = await fetch(`${ENDPOINT}/account`, {
      headers: {
        'X-Appwrite-Project': PROJECT_ID,
        'X-Appwrite-JWT': jwt
      }
    })
    const currentUser = await accountResponse.json().catch(() => ({}))
    if (!accountResponse.ok) return send(401, { error: 'Your admin sign-in expired. Sign in again.' })
    if (currentUser.$id !== adminUserId) return send(403, { error: 'This account is not allowed to use the admin inbox.' })

    const payload = JSON.parse(event.body || '{}')

    if (payload.action === 'threads') {
      const rows = await listRows(THREADS_TABLE_ID, [
        { method: 'orderDesc', column: '$createdAt' }
      ])
      return send(200, { rows })
    }

    if (payload.action === 'messages') {
      if (typeof payload.threadId !== 'string' || !payload.threadId) {
        return send(400, { error: 'Choose a conversation first.' })
      }
      const rows = await listRows(MESSAGES_TABLE_ID, [
        { method: 'equal', column: 'threadId', values: [payload.threadId] },
        { method: 'orderAsc', column: '$createdAt' }
      ])
      return send(200, { rows })
    }

    if (payload.action === 'reply') {
      const threadId = typeof payload.threadId === 'string' ? payload.threadId : ''
      const body = typeof payload.body === 'string' ? payload.body.trim() : ''
      if (!threadId || !body) return send(400, { error: 'Choose a conversation and enter a reply.' })
      if (body.length > 2000) return send(400, { error: 'Replies must be 2,000 characters or fewer.' })

      const threadResponse = await appwriteRequest(
        `${ENDPOINT}/tablesdb/${DATABASE_ID}/tables/${THREADS_TABLE_ID}/rows/${encodeURIComponent(threadId)}`
      )
      const visitorUserId = threadResponse.visitorUserId
      if (typeof visitorUserId !== 'string' || !visitorUserId) {
        return send(400, { error: 'This conversation is missing its visitor account ID.' })
      }

      const created = await appwriteRequest(
        `${ENDPOINT}/tablesdb/${DATABASE_ID}/tables/${MESSAGES_TABLE_ID}/rows`,
        {
          method: 'POST',
          body: JSON.stringify({
            rowId: 'unique()',
            data: {
              threadId,
              visitorUserId,
              sender: 'admin',
              body
            },
            permissions: [
              `read("user:${visitorUserId}")`,
              `read("user:${adminUserId}")`
            ]
          })
        }
      )
      return send(201, { row: created })
    }

    return send(400, { error: 'Unknown inbox action.' })
  } catch (error) {
    return send(500, { error: error.message || 'The inbox request failed.' })
  }
}
