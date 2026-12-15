'use client'
import { useState } from 'react'
import { left } from './left'
import { right } from './right'

export default function Page() {
  const [count, setCount] = useState(0)
  return (
    <button onClick={() => setCount(count + 1)}>
      {count}|app000|{left}|{right}
    </button>
  )
}
