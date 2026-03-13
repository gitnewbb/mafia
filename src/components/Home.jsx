import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import useStore from '../store/useStore';
import { db } from '../firebase';
import { ref, get, set, child } from 'firebase/database';
import { v4 as uuidv4 } from 'uuid';

export default function Home() {
  const [nickname, setNickname] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const { setCurrentUser, setCurrentRoom } = useStore();

  const handleJoin = async (isCreate) => {
    if (!nickname.trim()) {
      alert('닉네임을 입력해주세요.');
      return;
    }
    
    setLoading(true);
    let targetRoom = roomCode.toUpperCase();
    
    if (isCreate) {
      // 4자리 랜덤 영숫자
      targetRoom = Math.random().toString(36).substring(2, 6).toUpperCase();
    } else {
      if (!targetRoom.trim()) {
        alert('방 코드를 입력해주세요.');
        setLoading(false);
        return;
      }
    }

    const userId = uuidv4();
    const userObj = { uid: userId, nickname, isAlive: true, role: null };
    
    try {
      const roomRef = ref(db, `rooms/${targetRoom}`);
      const snapshot = await get(roomRef);
      
      if (isCreate) {
        if (snapshot.exists()) {
          alert('이미 존재하는 방 코드 오류. 다시 시도해주세요.');
          setLoading(false);
          return;
        }
        
        // 새 방 데이터 구조 세팅
        await set(roomRef, {
          status: 'waiting', 
          users: {
            [userId]: userObj
          },
          host: userId,
        });

        setCurrentUser(userObj);
        setCurrentRoom(targetRoom);
        navigate(`/room/${targetRoom}`);
        
      } else {
        if (!snapshot.exists()) {
          alert('존재하지 않는 방입니다.');
          setLoading(false);
          return;
        }
        
        const roomData = snapshot.val();
        if (roomData.status !== 'waiting') {
          alert('이미 게임이 진행 중인 방입니다.');
          setLoading(false);
          return;
        }
        
        // 기존 방에 유저 추가
        await set(child(roomRef, `users/${userId}`), userObj);
        
        setCurrentUser(userObj);
        setCurrentRoom(targetRoom);
        navigate(`/room/${targetRoom}`);
      }
      
    } catch (error) {
      console.error(error);
      alert('오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="home-screen">
      <h1 className="title">MAFI<span>A</span></h1>
      
      <input 
        type="text" 
        className="input-field"
        placeholder="사용할 닉네임"
        value={nickname}
        onChange={(e) => setNickname(e.target.value)}
        maxLength={10}
      />
      
      <div style={{ height: '20px' }}></div>
      
      <button 
        className="btn" 
        onClick={() => handleJoin(true)}
        disabled={loading}
      >
        새로운 방 만들기
      </button>

      <div style={{ margin: '30px 0', borderBottom: '1px solid #334155' }}></div>

      <input 
        type="text" 
        className="input-field"
        placeholder="입장할 방 코드 (4자리)"
        value={roomCode}
        onChange={(e) => setRoomCode(e.target.value)}
        maxLength={4}
      />
      
      <button 
        className="btn" 
        style={{ borderColor: 'var(--text-muted)', color: 'var(--text-main)' }}
        onClick={() => handleJoin(false)}
        disabled={loading}
      >
        코드로 입장
      </button>
    </div>
  );
}
