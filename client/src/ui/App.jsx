import React, { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { io } from 'socket.io-client'
import BoardView from './BoardView'

const API = import.meta.env.VITE_API_URL || 'http://localhost:4000'

function useAuth() {
  const [token, setToken] = useState(localStorage.getItem('token') || '')
  const [user, setUser] = useState(JSON.parse(localStorage.getItem('user') || 'null'))

  const headers = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token])

  const login = async (email, password) => {
    const { data } = await axios.post(`${API}/auth/login`, { email, password })
    localStorage.setItem('token', data.token)
    localStorage.setItem('user', JSON.stringify(data.user))
    setToken(data.token); setUser(data.user)
  }

  const register = async (username, email, password) => {
    const { data } = await axios.post(`${API}/auth/register`, { username, email, password })
    localStorage.setItem('token', data.token)
    localStorage.setItem('user', JSON.stringify(data.user))
    setToken(data.token); setUser(data.user)
  }

  const logout = () => { localStorage.clear(); setToken(''); setUser(null) }

  return { token, user, headers, login, register, logout }
}

export default function App() {
  const auth = useAuth()
  const [boards, setBoards] = useState([])
  const [newBoard, setNewBoard] = useState('')
  const [activeBoardId, setActiveBoardId] = useState(null)
  const [search, setSearch] = useState('')
  const [searchActive, setSearchActive] = useState(false)

  const socket = useMemo(() => io(API, { transports: ['websocket'] }), [])

  useEffect(() => {
    if (!auth.token) return
    axios.get(`${API}/boards`, { headers: auth.headers }).then(res => setBoards(res.data))
  }, [auth.token])

  const filteredBoards = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return boards
    return boards.filter(b => (b.title || '').toLowerCase().includes(q))
  }, [boards, search])

  const createBoard = async () => {
    if (!newBoard.trim()) return
    const { data } = await axios.post(`${API}/boards`, { title: newBoard }, { headers: auth.headers })
    setBoards([data, ...boards]); setNewBoard(''); setActiveBoardId(data.id)
  }

  const triggerSearch = () => {
    if (search.trim() === '') { setSearchActive(false); return }
    setSearchActive(true)
  }

  if (!auth.token) {
    return <AuthPage onLogin={auth.login} onRegister={auth.register} />
  }

  return (
    <div>
      <div className="topbar">
        <div style={{ width: 36, height: 36, background:'#ddd', borderRadius: '50%' }} />
        <input
          className="search"
          placeholder="Search"
          value={search}
          onChange={e => { setSearch(e.target.value); if (e.target.value === '') setSearchActive(false) }}
          onKeyDown={e => { if (e.key === 'Enter') triggerSearch() }}
        />
        <button className="btn" onClick={triggerSearch}>Search</button>
      </div>

      <div className="layout">
        <aside className="sidebar">
          <div>
            <div style={{ fontWeight: 700, marginBottom: 8 }}>Projects</div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input placeholder="New board title" value={newBoard} onChange={e => setNewBoard(e.target.value)} />
              <button className="btn" onClick={createBoard}>+</button>
            </div>
          </div>
          <div className="board-list">
            {(searchActive ? filteredBoards : boards).map(b => (
              <div key={b.id} className={"board-item " + (activeBoardId===b.id?'active':'')} onClick={()=>setActiveBoardId(b.id)}>
                {b.title}
              </div>
            ))}
            {searchActive && filteredBoards.length === 0 && (
              <div className="muted">No projects match "{search}"</div>
            )}
          </div>
        </aside>

        <main className="board">
          {activeBoardId ? (
            <BoardView api={API} boardId={activeBoardId} headers={auth.headers} socket={socket} user={auth.user} />
          ) : (
            <div className="muted">Select or create a board to get started.</div>
          )}
        </main>
      </div>
    </div>
  )
}

function AuthPage({ onLogin, onRegister }) {
  const [mode, setMode] = useState('login')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    if (mode === 'login') await onLogin(email, password)
    else await onRegister(username, email, password)
  }

  return (
    <div style={{ maxWidth: 420, margin: '80px auto' }}>
      <h2 style={{ marginTop: 0 }}>{mode === 'login' ? 'Login' : 'Register'}</h2>
      <form onSubmit={submit} style={{ display: 'grid', gap: 10 }}>
        {mode === 'register' && <input placeholder="Username" value={username} onChange={e=>setUsername(e.target.value)} />}
        <input placeholder="Email" value={email} onChange={e=>setEmail(e.target.value)} />
        <input type="password" placeholder="Password" value={password} onChange={e=>setPassword(e.target.value)} />
        <button className="btn" type="submit">{mode === 'login' ? 'Login' : 'Create account'}</button>
      </form>
      <p style={{ marginTop: 8 }}>
        {mode === 'login' ? "Don't have an account?" : "Have an account?"}{" "}
        <a onClick={()=>setMode(mode==='login'?'register':'login')} style={{ cursor: 'pointer' }}>
          {mode === 'login' ? 'Register' : 'Login'}
        </a>
      </p>
    </div>
  )
}
