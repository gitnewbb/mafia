import { useState } from 'react';
import useStore from '../store/useStore';
import { db } from '../firebase';
import { ref, update } from 'firebase/database';

export default function RoleActions({ roomData, roomId }) {
  const { currentUser } = useStore();
  const [selectedTarget, setSelectedTarget] = useState(null);
  
  const myData = roomData.users[currentUser.uid];
  const amIAlive = myData.isAlive;
  const myRole = myData.role;
  const isNight = roomData.status === 'night';
  const isVoting = roomData.status === 'voting';
  
  // 생존자 목록
  const aliveUsers = Object.values(roomData.users).filter(u => u.isAlive);
  const targets = aliveUsers.filter(u => u.uid !== currentUser.uid || myRole === 'doctor'); // 의사는 자힐 가능

  const handleAction = async () => {
    if (!selectedTarget) return;

    const updates = {};
    
    // 밤 액션
    if (isNight) {
      if (myRole === 'mafia') {
        updates[`rooms/${roomId}/nightActions/mafiaTarget`] = selectedTarget;
      } else if (myRole === 'doctor') {
        const lastHeal = myData.lastHealedTarget;
        if (lastHeal === selectedTarget) {
          alert('연속해서 같은 사람을 치료할 수 없습니다.');
          return;
        }
        
        updates[`rooms/${roomId}/users/${currentUser.uid}/lastHealedTarget`] = selectedTarget;
        updates[`rooms/${roomId}/nightActions/doctorTarget`] = selectedTarget;
      } else if (myRole === 'police') {
        updates[`rooms/${roomId}/nightActions/policeTarget`] = selectedTarget;
        const targetRole = roomData.users[selectedTarget].role;
        const isMafia = targetRole === 'mafia';
        alert(`조사 결과: ${roomData.users[selectedTarget].nickname}님은 마피아가 ${isMafia ? '맞습니다!' : '아닙니다.'}`);
      }
      
      // 행동 완료 표시 (중복 방지)
      updates[`rooms/${roomId}/users/${currentUser.uid}/actionCompleted`] = true;
    } 
    // 낮 투표 액션
    else if (isVoting) {
      updates[`rooms/${roomId}/votes/${currentUser.uid}`] = selectedTarget;
      // 투표 완료 표시
      updates[`rooms/${roomId}/users/${currentUser.uid}/voteCompleted`] = true;
    }

    await update(ref(db), updates);
    setSelectedTarget(null);
  };

  if (!amIAlive) {
    return <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: '20px' }}>관전 모드입니다.</div>;
  }

  // 액션 대기 렌더링
  if ((isNight && myData.actionCompleted) || (isVoting && myData.voteCompleted)) {
    return <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: '20px' }}>다른 플레이어를 기다리는 중...</div>;
  }

  // 낮 단계: 투표 시작 동의 버튼 표시
  if (roomData.status === 'day') {
    const consents = roomData.discussionConsents || {};
    const hasConsented = consents[currentUser.uid];
    const consentCount = Object.keys(consents).length;

    const handleConsent = async () => {
      await update(ref(db), {
        [`rooms/${roomId}/discussionConsents/${currentUser.uid}`]: true
      });
    };

    return (
      <div style={{ padding: '20px', borderTop: '1px solid #334155', background: 'var(--panel-bg)', textAlign: 'center' }}>
        <p style={{ marginBottom: '12px', color: 'var(--text-muted)' }}>
          충분히 대화하셨나요? 모두 동의하면 투표가 시작됩니다.
        </p>
        <div style={{ fontSize: '1.2rem', fontWeight: 'bold', color: 'var(--accent-neon)', marginBottom: '16px' }}>
          투표 시작 동의 현황: {consentCount} / {aliveUsers.length}
        </div>
        <button 
          className="btn" 
          style={{ width: '100%', opacity: hasConsented ? 0.6 : 1 }}
          onClick={handleConsent}
          disabled={hasConsented}
        >
          {hasConsented ? '동의 완료 (대기 중...)' : '투표하러 가기'}
        </button>
      </div>
    );
  }

  // 밤인데 시민인 경우 (할 거 없음)
  if (isNight && myRole === 'citizen') {
    return <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: '20px' }}>밤이 지날 때까지 대기하세요...</div>;
  }

  let title = '행동 선택';
  if (isNight) {
    if (myRole === 'mafia') title = '처형할 대상을 선택하세요';
    if (myRole === 'police') title = '조사할 대상을 선택하세요';
    if (myRole === 'doctor') title = '살릴 대상을 선택하세요 (자신 포함 가능)';
  } else if (isVoting) {
    title = '추방할 용의자를 투표하세요';
  }

  return (
    <div style={{ padding: '16px', borderTop: '1px solid #334155', background: 'var(--panel-bg)' }}>
      <h4 style={{ marginBottom: '12px', color: 'var(--accent-neon)', textAlign: 'center' }}>{title}</h4>
      
      <div className="card-grid">
        {targets.map(u => (
          <div 
            key={u.uid}
            onClick={() => u.isAlive && setSelectedTarget(u.uid)}
            className={`player-card ${selectedTarget === u.uid ? 'selected' : ''} ${!u.isAlive ? 'dead' : ''}`}
          >
            <div className="card-name">{u.nickname}</div>
            {!u.isAlive && <div className="dead-badge">사망</div>}
            {myRole === 'doctor' && myData.lastHealedTarget === u.uid && (
              <div className="card-status" style={{ color: 'var(--accent-mafia)' }}>(안됨: 연속치료)</div>
            )}
            <div className="card-status">{roomData.status === 'voting' ? '용의자' : '대상'}</div>
          </div>
        ))}
        
        {isVoting && (
          <div 
            onClick={() => setSelectedTarget('skip')}
            className={`player-card ${selectedTarget === 'skip' ? 'selected' : ''}`}
            style={{ borderStyle: 'dashed' }}
          >
            <div className="card-name">기권 (무효표)</div>
            <div className="card-status">선택 안함</div>
          </div>
        )}
      </div>

      <button className="btn" style={{ width: '100%', marginTop: '8px' }} onClick={handleAction} disabled={!selectedTarget}>
        선택 완료
      </button>
    </div>
  );
}
