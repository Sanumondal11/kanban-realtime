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
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPos, setMenuPos] = useState({ x: 0, y: 0 })
  const [infoOpen, setInfoOpen] = useState(false)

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

  const deleteBoard = async (board) => {
    if (!board || !board.id) return
    const ok = window.confirm(`Delete project "${board.title}"? This cannot be undone.`)
    if (!ok) return
    try {
      await axios.delete(`${API}/boards/${board.id}`, { headers: auth.headers })
      setBoards(prev => prev.filter(b => b.id !== board.id))
      if (activeBoardId === board.id) setActiveBoardId(null)
    } catch (e) {
      console.error('Failed to delete board', e)
      // optionally, show a UI error in future
    }
  }

  if (!auth.token) {
    return <AuthPage onLogin={auth.login} onRegister={auth.register} />
  }

  return (
    <div onClick={() => { if (menuOpen) setMenuOpen(false) }}>
      <div className="topbar">
        <div
          style={{ width: 36, height: 36, background:'#ddd', borderRadius: '50%', cursor: 'context-menu', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenuPos({ x: e.clientX, y: e.clientY });
            setMenuOpen(true);
          }}
          title={auth.user ? `${auth.user.username}` : 'User'}
        >
          {auth.user?.avatar_url ? (
            <img src={auth.user.avatar_url} alt="avatar" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          ) : null}
        </div>
        <input
          className="search"
          placeholder="Search"
          value={search}
          onChange={e => { setSearch(e.target.value); if (e.target.value === '') setSearchActive(false) }}
          onKeyDown={e => { if (e.key === 'Enter') triggerSearch() }}
        />
        <button className="btn" onClick={triggerSearch}>Search</button>
      </div>

      {menuOpen && (
        <div
          style={{ position: 'fixed', top: menuPos.y, left: menuPos.x, background: '#fff', border: '1px solid #ddd', borderRadius: 6, boxShadow: '0 4px 10px rgba(0,0,0,0.08)', zIndex: 1000, overflow: 'hidden' }}
          onClick={(e) => e.stopPropagation()}
        >
          <div
            onClick={() => { setInfoOpen(true); setMenuOpen(false) }}
            style={{ padding: '8px 12px', cursor: 'pointer' }}
          >
            Info
          </div>
          <div style={{ height: 1, background: '#eee' }} />
          <div
            onClick={() => { setMenuOpen(false); setActiveBoardId(null); auth.logout() }}
            style={{ padding: '8px 12px', cursor: 'pointer', color: '#b00' }}
          >
            Logout
          </div>
        </div>
      )}

      {infoOpen && auth.user && (
        <div
          onClick={() => setInfoOpen(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.25)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}
        >
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', padding: 16, borderRadius: 8, minWidth: 280 }}>
            <h3 style={{ marginTop: 0 }}>Account Info</h3>
            <div className="muted" style={{ marginBottom: 8 }}>Signed in as</div>
            <div><strong>Username:</strong> {auth.user.username}</div>
            <div><strong>Email:</strong> {auth.user.email}</div>
            <div style={{ marginTop: 16, textAlign: 'right' }}>
              <button className="btn" onClick={() => setInfoOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      )}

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
              <div key={b.id} className={"board-item " + (activeBoardId===b.id?'active':'')} onClick={()=>setActiveBoardId(b.id)} style={{ display:'flex', alignItems:'center', justifyContent:'space-between', gap:8 }}>
                <span>{b.title}</span>
                <button
                  className="btn"
                  title="Delete project"
                  onClick={(e)=>{ e.stopPropagation(); deleteBoard(b); }}
                  style={{ padding: '2px 6px' }}
                >
                  ×
                </button>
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

  // Google Sign-In
  const googleDivRef = React.useRef(null)
  const API = import.meta.env.VITE_API_URL || 'http://localhost:4000'
  const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || ''

  React.useEffect(() => {
    const init = () => {
      if (!window.google || !GOOGLE_CLIENT_ID || !googleDivRef.current) return
      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: async (response) => {
          try {
            const res = await fetch(`${API}/auth/google`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id_token: response.credential })
            })
            if (!res.ok) throw new Error('Google auth failed')
            const data = await res.json()
            localStorage.setItem('token', data.token)
            localStorage.setItem('user', JSON.stringify(data.user))
            // force page reload to mount the app state
            window.location.reload()
          } catch (e) {
            console.error(e)
            alert('Google sign-in failed')
          }
        },
        ux_mode: 'popup',
      })
      window.google.accounts.id.renderButton(googleDivRef.current, { theme: 'outline', size: 'large', shape: 'rectangular', width: 320, text: 'signin_with' })
    }
    // If script already loaded
    if (window.google) init()
    else {
      const check = setInterval(() => { if (window.google) { clearInterval(check); init() } }, 300)
      return () => clearInterval(check)
    }
  }, [GOOGLE_CLIENT_ID])

  return (
    <div className="auth-container">
      <div className="auth-logo">
        {/* Simple clock glyph as a logo to echo your reference image */}
        <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <circle cx="12" cy="12" r="9" stroke="var(--accent)" strokeWidth="2" fill="#fff" />
          <path d="M12 7v5l3 2" stroke="var(--text)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <div className="auth-card">
        <h2>{mode === 'login' ? 'Login' : 'Register'}</h2>
        <form onSubmit={submit} className="auth-actions">
          {mode === 'register' && <input placeholder="Username" value={username} onChange={e=>setUsername(e.target.value)} />}
          <input placeholder="Email" value={email} onChange={e=>setEmail(e.target.value)} />
          <input type="password" placeholder="Password" value={password} onChange={e=>setPassword(e.target.value)} />
          <button className="btn" type="submit">{mode === 'login' ? 'Login' : 'Create account'}</button>
        </form>
        <div className="auth-divider" />
        <div style={{ display: 'grid', gap: 10, marginTop: 8 }}>
          <div className="muted" style={{ textAlign: 'center' }}>or</div>
          <div ref={googleDivRef} style={{ display: 'flex', justifyContent: 'center' }} />
          {!GOOGLE_CLIENT_ID && (
            <div className="muted" style={{ fontSize: 12, textAlign: 'center' }}>
              Set VITE_GOOGLE_CLIENT_ID to enable Google Sign-In
            </div>
          )}
        </div>
        <p style={{ marginTop: 8, textAlign: 'center' }}>
          {mode === 'login' ? "Don't have an account?" : "Have an account?"}{" "}
          <a onClick={()=>setMode(mode==='login'?'register':'login')} style={{ cursor: 'pointer' }}>
            {mode === 'login' ? 'Register' : 'Login'}
          </a>
        </p>
      </div>
    </div>
  )
}
