import { useState } from 'react'
import { shared } from '../lib/shared'
import { left } from '../api/left'
import { right } from '../api/right'
import './style.css'

export default function App() {
  const [count, setCount] = useState(0)
  return (
    <button onClick={() => setCount(count + 1)}>
      {count}|app000|{shared}|{left}|{right}
    </button>
  )
}
