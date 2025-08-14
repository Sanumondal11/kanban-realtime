import React, { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd'

export default function BoardView({ api, boardId, headers, socket, user }) {
  const [state, setState] = useState({ board: null, lists: [], cards: [], activities: [], members: [] })
  const [newList, setNewList] = useState('')
  const [newCardByList, setNewCardByList] = useState({})

  useEffect(() => {
    socket.emit('join-board', boardId)
    const handler = () => refresh()
    socket.on('board-updated', handler)
    refresh()
    return () => { socket.emit('leave-board', boardId); socket.off('board-updated', handler) }
  }, [boardId])

  const refresh = async () => {
    const { data } = await axios.get(`${api}/boards/${boardId}`, { headers })
    setState(data)
  }

  const createList = async () => {
    if (!newList.trim()) return
    await axios.post(`${api}/boards/${boardId}/lists`, { title: newList }, { headers })
    setNewList('')
  }

  const createCard = async (listId) => {
    const title = (newCardByList[listId] || '').trim()
    if (!title) return
    await axios.post(`${api}/lists/${listId}/cards`, { title }, { headers })
    setNewCardByList(s => ({ ...s, [listId]: '' }))
  }

  const listsOrdered = useMemo(() => [...state.lists].sort((a,b) => a.position - b.position), [state.lists])
  const cardsByList = useMemo(() => {
    const map = {}; for (const c of state.cards) { (map[c.list_id] ||= []).push(c) }
    for (const id in map) map[id].sort((a,b)=>a.position-b.position)
    return map
  }, [state.cards])

  const onDragEnd = async (result) => {
    const { source, destination, draggableId } = result
    if (!destination) return
    const sourceListId = +source.droppableId
    const destListId = +destination.droppableId
    const cardId = +draggableId

    // optimistic UI
    setState(prev => {
      const next = { ...prev, cards: [...prev.cards] }
      const from = next.cards.filter(c => c.list_id === sourceListId).sort((a,b)=>a.position-b.position)
      const to = next.cards.filter(c => c.list_id === destListId).sort((a,b)=>a.position-b.position)

      const [removed] = from.splice(source.index, 1)
      to.splice(destination.index, 0, removed)
      from.forEach((c, i) => { c.position = i; })
      to.forEach((c, i) => { c.position = i; c.list_id = destListId })

      return next
    })

    // Persist: compute positions by reading DOM order
    const updates = []
    const domLists = document.querySelectorAll('[data-list]')
    domLists.forEach(dl => {
      const listId = +dl.getAttribute('data-list')
      const children = dl.querySelectorAll('[data-card]')
      children.forEach((child, idx) => {
        updates.push({ id: +child.getAttribute('data-card'), list_id: listId, position: idx })
      })
    })
    try {
      await axios.post(`${api}/cards/reorder`, { updates }, { headers })
    } catch (e) {
      await refresh()
    }
  }

  return (
    <div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 8 }}>
        <h3 style={{ margin: 0 }}>{state.board?.title || 'Board'}</h3>
        <span className="muted">Members: {state.members.map(m=>m.username).join(', ')}</span>
      </div>

      <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 8 }}>
        <input placeholder="Add list..." value={newList} onChange={e=>setNewList(e.target.value)} />
        <button className="btn" onClick={createList}>Add</button>
      </div>

      <div className="columns">
        <DragDropContext onDragEnd={onDragEnd}>
          {listsOrdered.map(list => (
            <Droppable droppableId={String(list.id)} key={list.id}>
              {(provided) => (
                <div ref={provided.innerRef} {...provided.droppableProps} className="column" data-list={list.id}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h4>{list.title}</h4>
                    <span className="muted">{(cardsByList[list.id]?.length || 0)}</span>
                  </div>

                  <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
                    {(cardsByList[list.id] || []).map((card, index) => (
                      <Draggable draggableId={String(card.id)} index={index} key={card.id}>
                        {(p) => (
                          <div ref={p.innerRef} {...p.draggableProps} {...p.dragHandleProps} className="card" data-card={card.id} style={p.draggableProps.style}>
                            <div style={{ fontWeight: 600 }}>{card.title}</div>
                            {card.description ? <div className="muted" style={{ fontSize: 12 }}>{card.description}</div> : null}
                          </div>
                        )}
                      </Draggable>
                    ))}
                    {provided.placeholder}
                  </div>

                  <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                    <input placeholder="New card" value={newCardByList[list.id] || ''}
                           onChange={e=>setNewCardByList(s=>({ ...s, [list.id]: e.target.value }))} />
                    <button className="btn" onClick={()=>createCard(list.id)}>Add</button>
                  </div>
                </div>
              )}
            </Droppable>
          ))}
        </DragDropContext>

        <ActivityPanel api={api} boardId={boardId} headers={headers} />
      </div>
    </div>
  )
}

function ActivityPanel({ api, boardId, headers }) {
  const [items, setItems] = useState([])
  useEffect(() => {
    const load = async () => {
      const { data } = await axios.get(`${api}/boards/${boardId}/activities`, { headers })
      setItems(data)
    }
    load()
  }, [boardId])
  return (
    <div className="activity">
      <h4>Activity</h4>
      <ul style={{ padding: 0, margin: 0 }}>
        {items.map(a => (
          <li key={a.id}>
            <div className="muted" style={{ fontSize: 12 }}>{new Date(a.created_at).toLocaleString()}</div>
            <div><strong>{a.username || 'Someone'}</strong> {a.action}</div>
          </li>
        ))}
      </ul>
    </div>
  )
}
