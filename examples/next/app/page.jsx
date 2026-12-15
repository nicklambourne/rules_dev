'use client'
import { useEffect, useState } from 'react'
import { left } from './left'
import { label } from '@ui/label'
import { right } from './right'

export default function Page() {
  const [count, setCount] = useState(0)
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  return (
    <button aria-label={label} disabled={!ready} onClick={() => setCount(count + 1)}>
      {count}|app000|{left}|{right}
    </button>
  )
}
