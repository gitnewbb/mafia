import { useState, useRef, useEffect } from 'react';
import useStore from '../store/useStore';
import { db } from '../firebase';
import { ref, push, set } from 'firebase/database';

export default function Chat({ roomData, roomId }) {
  const { currentUser } = useStore();
  const [msg, setMsg] = useState('');
  const chatEndRef = useRef(null);

  const messages = roomData.messages ? Object.values(roomData.messages) : [];

  // 새 메시지 자동 스크롤
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendChat = async (e) => {
    e.preventDefault();
    if (!msg.trim()) return;

    const myRole = roomData.users[currentUser.uid].role;
    const isAlive = roomData.users[currentUser.uid].isAlive;

    // 밤이면서 마피아가 아닐 때 (채팅 안됨 - 경찰, 의사, 시민)
    if (roomData.status === 'night' && isAlive && myRole !== 'mafia') {
      alert('밤에는 마피아만 채팅할 수 있습니다.');
      return;
    }

    // 사망자일 때 (사망자 전용 채팅)
    let chatType = 'normal';
    if (!isAlive) chatType = 'dead';
    else if (roomData.status === 'night' && myRole === 'mafia') chatType = 'mafia';

    const newMsgRef = push(ref(db, `rooms/${roomId}/messages`));
    await set(newMsgRef, {
      senderId: currentUser.uid,
      senderName: currentUser.nickname,
      text: msg,
      type: chatType, // 'normal', 'mafia', 'dead', 'system'
      timestamp: Date.now()
    });
    
    setMsg('');
  };

  const amIAlive = roomData.users[currentUser.uid].isAlive;
  const myRole = roomData.users[currentUser.uid].role;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      
      {/* 시스템 메시지 박스 */}
      {roomData.systemMessage && (
        <div style={{ background: 'rgba(239,68,68,0.2)', padding: '10px', textAlign: 'center', borderBottom: '1px solid var(--accent-mafia)', color: 'var(--accent-mafia)', fontWeight: 'bold' }}>
          {roomData.systemMessage}
        </div>
      )}

      {/* 채팅 내역 */}
      <div className="scroller" style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {messages.map((m, idx) => {
          
          // 필터링 로직
          if (m.type === 'mafia' && myRole !== 'mafia' && amIAlive) return null; // 산 사람 중 마피아만 마피아톡을 봄
          if (m.type === 'dead' && amIAlive) return null; // 산 사람은 죽은 자의 대화를 못 봄

          let msgStyle = { color: 'var(--text-main)' };
          let badge = '';

          if (m.type === 'system') {
            msgStyle = { color: 'var(--accent-neon)', fontStyle: 'italic', textAlign: 'center', width: '100%' };
            return <div key={idx} style={msgStyle}>{m.text}</div>;
          }

          if (m.type === 'mafia') {
            msgStyle = { color: 'var(--accent-mafia)' };
            badge = '[마피아] ';
          } else if (m.type === 'dead') {
            msgStyle = { color: 'var(--text-muted)' };
            badge = '[사망자] ';
          }

          const isMe = m.senderId === currentUser.uid;

          return (
            <div key={idx} style={{ textAlign: isMe ? 'right' : 'left' }}>
              {!isMe && <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{badge}{m.senderName}</div>}
              {isMe && badge && <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{badge}</div>}
              
              <div style={{ 
                display: 'inline-block', 
                background: isMe ? 'var(--accent-neon)' : 'rgba(255,255,255,0.1)', 
                color: isMe ? '#000' : msgStyle.color,
                padding: '8px 12px', 
                borderRadius: '12px',
                borderBottomRightRadius: isMe ? '0' : '12px',
                borderBottomLeftRadius: !isMe ? '0' : '12px',
                maxWidth: '80%',
                wordBreak: 'break-all'
              }}>
                {m.text}
              </div>
            </div>
          );
        })}
        <div ref={chatEndRef} />
      </div>

      {/* 입력 박스 */}
      <form onSubmit={sendChat} style={{ display: 'flex', padding: '12px', background: 'rgba(0,0,0,0.5)' }}>
        <input 
          type="text" 
          value={msg} 
          onChange={(e) => setMsg(e.target.value)}
          placeholder={!amIAlive ? "사망자 채팅..." : roomData.status === 'night' ? (myRole === 'mafia' ? "마피아 대화..." : "밤에는 대화할 수 업습니다.") : "메시지 입력..."}
          disabled={roomData.status === 'night' && amIAlive && myRole !== 'mafia'}
          style={{ 
            flex: 1, padding: '12px', borderRadius: '8px', border: '1px solid var(--text-muted)', background: 'transparent', color: '#fff', outline: 'none'
          }}
        />
        <button type="submit" style={{ marginLeft: '8px', padding: '0 20px', background: 'var(--accent-neon)', color: '#000', border: 'none', borderRadius: '8px', fontWeight: 'bold', cursor: 'pointer' }}>
          전송
        </button>
      </form>
    </div>
  );
}
