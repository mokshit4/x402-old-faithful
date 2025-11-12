'use client'

import { useMemo, useState } from 'react'

const defaultSingle = JSON.stringify(
  {
    jsonrpc: '2.0',
    id: 1,
    method: 'getBlock',
    params: [123456789, { transactionDetails: 'signatures' }],
  },
  null,
  2,
)

const defaultBatch = JSON.stringify(
  [
    { jsonrpc: '2.0', id: 'a', method: 'getTransaction', params: ['<txSig>'] },
    { jsonrpc: '2.0', id: 'b', method: 'getSignaturesForAddress', params: ['<address>', { limit: 50 }] },
  ],
  null,
  2,
)

export default function ConsolePage() {
  const [singleBody, setSingleBody] = useState(defaultSingle)
  const [batchBody, setBatchBody] = useState(defaultBatch)
  const [output, setOutput] = useState<string>('')
  const [remaining, setRemaining] = useState<string>('-')

  const parsedSingle = useMemo(() => {
    try {
      return JSON.parse(singleBody)
    } catch {
      return null
    }
  }, [singleBody])

  const parsedBatch = useMemo(() => {
    try {
      const v = JSON.parse(batchBody)
      return Array.isArray(v) ? v : null
    } catch {
      return null
    }
  }, [batchBody])

  async function runSingle(jsonMode: boolean) {
    setOutput('Running...')
    setRemaining('-')
    const res = await fetch('/api/rpc', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(jsonMode ? {} : { Accept: 'text/html' }),
      },
      body: JSON.stringify(parsedSingle),
    })
    if (!jsonMode && res.status === 402) {
      // Post via a form to open the 402 HTML in a top-level tab (wallets inject here)
      const form = document.createElement('form')
      form.method = 'POST'
      form.action = '/api/rpc?html=1'
      form.target = '_blank'
      const input = document.createElement('input')
      input.type = 'hidden'
      input.name = 'json'
      input.value = JSON.stringify(parsedSingle)
      form.appendChild(input)
      document.body.appendChild(form)
      form.submit()
      form.remove()
      setOutput('Opened paywall window.')
      return
    }
    const text = await res.text()
    const remain = res.headers.get('X-Pass-Remaining')
    setRemaining(remain ?? '-')
    setOutput(text)
  }

  async function runBatch(jsonMode: boolean) {
    setOutput('Running...')
    setRemaining('-')
    const res = await fetch('/api/rpc/batch', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(jsonMode ? {} : { Accept: 'text/html' }),
      },
      body: JSON.stringify(parsedBatch),
    })
    if (!jsonMode && res.status === 402) {
      const form = document.createElement('form')
      form.method = 'POST'
      form.action = '/api/rpc/batch?html=1'
      form.target = '_blank'
      const input = document.createElement('input')
      input.type = 'hidden'
      input.name = 'json'
      input.value = JSON.stringify(parsedBatch)
      form.appendChild(input)
      document.body.appendChild(form)
      form.submit()
      form.remove()
      setOutput('Opened paywall window.')
      return
    }
    const text = await res.text()
    const remain = res.headers.get('X-Pass-Remaining')
    setRemaining(remain ?? '-')
    setOutput(text)
  }

  async function buyPass() {
    window.open('/api/pass/purchase?html=1', '_blank')
  }

  return (
    <div className="flex min-h-screen items-start justify-center bg-zinc-50 font-sans dark:bg-black p-8">
      <main className="w-full max-w-5xl grid grid-cols-1 gap-8">
        <header className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">x402 RPC Console</h1>
          <div className="flex items-center gap-3">
            <button
              onClick={buyPass}
              className="px-4 py-2 bg-purple-600 text-white rounded-md hover:opacity-90"
            >
              Buy Pass ($0.10)
            </button>
            <div className="text-sm text-gray-600 dark:text-gray-400">
              Remaining credits: <span className="font-semibold">{remaining}</span>
            </div>
          </div>
        </header>

        <section className="grid md:grid-cols-2 gap-8">
          <div className="space-y-3">
            <h2 className="font-semibold">Single JSON‑RPC</h2>
            <textarea
              value={singleBody}
              onChange={(e) => setSingleBody(e.target.value)}
              className="w-full h-56 rounded-md border p-3 font-mono text-sm"
            />
            <div className="flex gap-3">
              <button
                onClick={() => runSingle(true)}
                disabled={!parsedSingle}
                className="px-4 py-2 bg-neutral-800 text-white rounded-md disabled:opacity-50"
              >
                Run (JSON)
              </button>
              <button
                onClick={() => runSingle(false)}
                disabled={!parsedSingle}
                className="px-4 py-2 bg-blue-600 text-white rounded-md disabled:opacity-50"
              >
                Run Once (Paywall)
              </button>
            </div>
          </div>

          <div className="space-y-3">
            <h2 className="font-semibold">Batch JSON‑RPC</h2>
            <textarea
              value={batchBody}
              onChange={(e) => setBatchBody(e.target.value)}
              className="w-full h-56 rounded-md border p-3 font-mono text-sm"
            />
            <div className="flex gap-3">
              <button
                onClick={() => runBatch(true)}
                disabled={!parsedBatch}
                className="px-4 py-2 bg-neutral-800 text-white rounded-md disabled:opacity-50"
              >
                Run (JSON)
              </button>
              <button
                onClick={() => runBatch(false)}
                disabled={!parsedBatch}
                className="px-4 py-2 bg-blue-600 text-white rounded-md disabled:opacity-50"
              >
                Run Once (Paywall)
              </button>
            </div>
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="font-semibold">Result</h2>
          <pre className="w-full min-h-40 rounded-md border p-3 bg-white dark:bg-zinc-900 overflow-auto text-sm">
{output}
          </pre>
        </section>
      </main>
    </div>
  )
}


