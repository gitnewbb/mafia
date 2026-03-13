import { useEffect, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import useStore from '../store/useStore';
import { db } from '../firebase';
import { ref, onValue, update, remove } from 'firebase/database';

import Chat from './Chat';
import RoleActions from './RoleActions';

export default function GameRoom() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const { currentUser } = useStore();
  const [roomData, setRoomData] = useState(null);
  const [showRoleReveal, setShowRoleReveal] = useState(false);
  const [prevStatus, setPrevStatus] = useState('waiting');
  
  // 로그 기록 함수 (방장만 전송)
  const addLog = useCallback(async (text) => {
    if (roomData?.host !== currentUser?.uid) return;
    const logRef = ref(db, `rooms/${roomId}/logs`);
    const newLog = {
      text,
      timestamp: Date.now()
    };
    await update(ref(db), {
      [`rooms/${roomId}/logs/${Date.now()}`]: newLog
    });
  }, [roomId, currentUser, roomData?.host]);

  // 게임 페이즈 전환 로직 (방장만 실행)
  const checkGamePhase = useCallback(async (data) => {
    if (data.host !== currentUser?.uid) return;
    if (data.status === 'waiting') return;

    const aliveUsers = Object.values(data.users).filter(u => u.isAlive);
    const mafiaCount = aliveUsers.filter(u => u.role === 'mafia').length;
    const citizenCount = aliveUsers.length - mafiaCount;

    // 승패 판정
    if (mafiaCount >= citizenCount) {
      if (data.status !== 'result' || data.resultWinner !== 'mafia') {
         await addLog('마피아팀이 승리하며 게임이 종료되었습니다.');
         await update(ref(db), { 
           [`rooms/${roomId}/status`]: 'result',
           [`rooms/${roomId}/resultWinner`]: 'mafia',
           [`rooms/${roomId}/systemMessage`]: '마피아팀이 승리했습니다!'
         });
      }
      return;
    } else if (mafiaCount === 0) {
      if (data.status !== 'result' || data.resultWinner !== 'citizen') {
         await addLog('시민팀이 승리하며 게임이 종료되었습니다.');
         await update(ref(db), { 
           [`rooms/${roomId}/status`]: 'result',
           [`rooms/${roomId}/resultWinner`]: 'citizen',
           [`rooms/${roomId}/systemMessage`]: '시민팀이 승리했습니다!'
         });
      }
      return;
    }

    // 낮 -> 투표 전환 체크 (전원 동의 시)
    if (data.status === 'day') {
      const consents = data.discussionConsents || {};
      const consentCount = Object.keys(consents).length;
      const isTimeOut = data.discussionTimerStart && (Date.now() - data.discussionTimerStart >= 120000);

      if ((consentCount > 0 && consentCount === aliveUsers.length) || isTimeOut) {
        await addLog(isTimeOut ? '토론 시간이 종료되어 투표를 시작합니다.' : '모든 플레이어가 동의하여 투표를 시작합니다.');
        await update(ref(db), { 
          [`rooms/${roomId}/status`]: 'voting',
          [`rooms/${roomId}/discussionConsents`]: null,
          [`rooms/${roomId}/discussionTimerStart`]: null,
          [`rooms/${roomId}/votingTimerStart`]: Date.now(),
          [`rooms/${roomId}/systemMessage`]: '투표가 시작되었습니다! (30초 제한)'
        });
      }
    }

    // 투표 -> 밤 자동 전환 (30초 만료 시)
    if (data.status === 'voting' && data.votingTimerStart) {
      const elapsed = Date.now() - data.votingTimerStart;
      if (elapsed >= 30000) {
        // 투표 강제 종료 로직 (현재 모든 투표 완료 시 처리가 하단에 있으므로, 여기서도 같은 처리 호출 가능)
        // 여기서는 투표 완료 로직을 별도로 트리거하거나, voteCount >= aliveUsers.length 조건을 기다립니다.
        // 다만 미투표자 발생 시를 대비해 여기서 강제 정산 로직을 넣는 것이 좋습니다.
      }
    }

    // 밤 결과 처리
    if (data.status === 'night') {
      const mafiaTarget = data.nightActions?.mafiaTarget;
      const doctorTarget = data.nightActions?.doctorTarget;
      
      const mafiaAlive = aliveUsers.find(u => u.role === 'mafia');
      const doctorAlive = aliveUsers.find(u => u.role === 'doctor');
      
      const isMafiaDone = !mafiaAlive || mafiaTarget;
      const isDoctorDone = !doctorAlive || doctorTarget;

      if (isMafiaDone && isDoctorDone) {
        let deadPerson = null;
        if (mafiaTarget && mafiaTarget !== doctorTarget) {
          deadPerson = mafiaTarget;
        }

        const updates = { 
          [`rooms/${roomId}/status`]: 'day',
          [`rooms/${roomId}/nightActions`]: null, 
          [`rooms/${roomId}/votes`]: null,
          [`rooms/${roomId}/discussionTimerStart`]: Date.now()
        };

        aliveUsers.forEach(u => {
          updates[`rooms/${roomId}/users/${u.uid}/actionCompleted`] = null;
          updates[`rooms/${roomId}/users/${u.uid}/voteCompleted`] = null;
        });

        if (deadPerson) {
          updates[`rooms/${roomId}/users/${deadPerson}/isAlive`] = false;
          const msg = `지난 밤, ${data.users[deadPerson].nickname}님이 마피아에게 살해당했습니다.`;
          await addLog(msg);
          updates[`rooms/${roomId}/systemMessage`] = `${msg} 생존자들은 논의 후 투표를 진행해주세요.`;
        } else {
          const msg = `지난 밤은 의사의 활약 또는 마피아의 변심으로 인해 아무 일도 없었습니다.`;
          await addLog(msg);
          updates[`rooms/${roomId}/systemMessage`] = `${msg} 생존자들은 논의 후 투표를 진행해주세요.`;
        }

        await update(ref(db), updates);
      }
    }

    // 투표 결과 처리
    if (data.status === 'voting') {
      const votes = data.votes || {};
      const voteCount = Object.keys(votes).length;
      const isTimeOut = data.votingTimerStart && (Date.now() - data.votingTimerStart >= 30000);
      
      if (voteCount >= aliveUsers.length || isTimeOut) {
        // 모든 투표 완료 또는 시간 초과
        const voteTally = {};
        let maxVotes = 0;
        let elected = null;
        let isTie = false;

        Object.values(votes).forEach(target => {
          if (target === 'skip') return;
          voteTally[target] = (voteTally[target] || 0) + 1;
          if (voteTally[target] > maxVotes) {
            maxVotes = voteTally[target];
            elected = target;
            isTie = false;
          } else if (voteTally[target] === maxVotes) {
            isTie = true;
          }
        });

        const updates = { 
          [`rooms/${roomId}/status`]: 'night',
          [`rooms/${roomId}/votes`]: null,
          [`rooms/${roomId}/votingTimerStart`]: null
        };

        aliveUsers.forEach(u => {
          updates[`rooms/${roomId}/users/${u.uid}/voteCompleted`] = null;
          updates[`rooms/${roomId}/users/${u.uid}/actionCompleted`] = null;
        });

        if (elected && !isTie) {
          updates[`rooms/${roomId}/users/${elected}/isAlive`] = false;
          const msg = `투표 결과, ${data.users[elected].nickname}님이 용의자로 지목되어 처형되었습니다.`;
          await addLog(msg);
          updates[`rooms/${roomId}/systemMessage`] = `${msg} 밤이 되었습니다.`;
        } else {
          const msg = `투표 결과 동률 또는 기권 다수로 인해 처형자가 없습니다.`;
          await addLog(msg);
          updates[`rooms/${roomId}/systemMessage`] = `${msg} 밤이 되었습니다.`;
        }
        
        // 라운드 증가
        updates[`rooms/${roomId}/round`] = (data.round || 1) + 1;

        await update(ref(db), updates);
      }
    }
  }, [roomId, currentUser, addLog]);

  // NPC 시뮬레이터 (방장만 실행)
  useEffect(() => {
    if (roomData?.host !== currentUser?.uid || roomData?.status === 'waiting') return;
    
    const aliveNPCs = Object.values(roomData.users).filter(u => u.isAlive && u.isNPC);
    if (aliveNPCs.length === 0) return;

    // 봇들의 채팅 시뮬레이션 (낮 단계에서만)
    if (roomData.status === 'day') {
      const npcIds = aliveNPCs.map(u => u.uid);
      
      // 약 7초 뒤에 첫 멘트, 9초 뒤에 두 번째 멘트 (지정 멘트 2번 반복)
      const timer1 = setTimeout(async () => {
        if (aliveNPCs.length === 0) return;
        const randomNPC = aliveNPCs[Math.floor(Math.random() * aliveNPCs.length)];
        const now = Date.now();
        await update(ref(db), {
          [`rooms/${roomId}/messages/${now}`]: {
            uid: randomNPC.uid,
            nickname: randomNPC.nickname,
            text: "저는 정말 시민이라니까요! 투표하지 마세요!",
            role: randomNPC.role,
            timestamp: now
          }
        });
      }, 7000);

      const timer2 = setTimeout(async () => {
        if (aliveNPCs.length === 0) return;
        const randomNPC = aliveNPCs[Math.floor(Math.random() * aliveNPCs.length)];
        const now = Date.now();
        await update(ref(db), {
          [`rooms/${roomId}/messages/${now}`]: {
            uid: randomNPC.uid,
            nickname: randomNPC.nickname,
            text: "저는 정말 시민이라니까요! 투표하지 마세요!",
            role: randomNPC.role,
            timestamp: now
          }
        });
      }, 9000);

      return () => { clearTimeout(timer1); clearTimeout(timer2); };
    }

    // 봇들의 액션 시뮬레이션 (밤/투표)
    const simulateBotActions = async () => {
      const updates = {};
      const aliveUsers = Object.values(roomData.users).filter(u => u.isAlive);
      
      for (const bot of aliveNPCs) {
        // 밤 액션
        if (roomData.status === 'night' && !bot.actionCompleted) {
          const targets = aliveUsers.filter(u => u.uid !== bot.uid || bot.role === 'doctor');
          const randomTarget = targets[Math.floor(Math.random() * targets.length)].uid;
          
          if (bot.role === 'mafia') updates[`rooms/${roomId}/nightActions/mafiaTarget`] = randomTarget;
          if (bot.role === 'doctor') updates[`rooms/${roomId}/nightActions/doctorTarget`] = randomTarget;
          if (bot.role === 'police') updates[`rooms/${roomId}/nightActions/policeTarget`] = randomTarget;
          
          updates[`rooms/${roomId}/users/${bot.uid}/actionCompleted`] = true;
        }
        // 투표 액션
        if (roomData.status === 'voting' && !bot.voteCompleted) {
          const randomTarget = aliveUsers[Math.floor(Math.random() * aliveUsers.length)].uid;
          updates[`rooms/${roomId}/votes/${bot.uid}`] = randomTarget;
          updates[`rooms/${roomId}/users/${bot.uid}/voteCompleted`] = true;
        }
        // 낮 동의 세션
        if (roomData.status === 'day' && (!roomData.discussionConsents || !roomData.discussionConsents[bot.uid])) {
          // 5초 뒤 자동 동의 (너무 빠르지 않게)
          setTimeout(() => {
            update(ref(db), { [`rooms/${roomId}/discussionConsents/${bot.uid}`]: true });
          }, 5000);
        }
      }
      if (Object.keys(updates).length > 0) {
        await update(ref(db), updates);
      }
    };

    simulateBotActions();
  }, [roomId, currentUser, roomData]);

  useEffect(() => {
    if (!currentUser) {
      navigate('/');
      return;
    }

    const roomRef = ref(db, `rooms/${roomId}`);
    const unsubscribe = onValue(roomRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        setRoomData(data);
        checkGamePhase(data);
      } else {
        alert('방이 삭제되었거나 존재하지 않습니다.');
        navigate('/');
      }
    });

    return () => unsubscribe();
  }, [roomId, currentUser, navigate, checkGamePhase]);

  const startGame = async () => {
    if (!roomData || roomData.host !== currentUser.uid) return;
    
    const users = Object.keys(roomData.users);
    if (users.length < 4) {
      alert('최소 4명의 플레이어가 필요합니다.');
      return;
    }

    const roles = ['mafia', 'police', 'doctor'];
    while (roles.length < users.length) roles.push('citizen');
    
    for (let i = roles.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [roles[i], roles[j]] = [roles[j], roles[i]];
    }

    const updates = {};
    users.forEach((uid, index) => {
      updates[`rooms/${roomId}/users/${uid}/role`] = roles[index];
      updates[`rooms/${roomId}/users/${uid}/isAlive`] = true;
    });
    updates[`rooms/${roomId}/status`] = 'night';
    updates[`rooms/${roomId}/round`] = 1; // 라운드 초기화
    updates[`rooms/${roomId}/systemMessage`] = '첫 날 밤이 되었습니다. 특수 직업은 행동을 선택하세요.';

    await update(ref(db), updates);
  };

  const leaveRoom = async () => {
    if (roomData && roomData.host === currentUser.uid) {
      await remove(ref(db, `rooms/${roomId}`));
    } else {
      await remove(ref(db, `rooms/${roomId}/users/${currentUser.uid}`));
    }
    useStore.getState().reset();
    navigate('/');
  };

  useEffect(() => {
    if (roomData?.status === 'night' && prevStatus === 'waiting') {
      setShowRoleReveal(true);
      setTimeout(() => setShowRoleReveal(false), 4000);
    }
    setPrevStatus(roomData?.status || 'waiting');
  }, [roomData?.status]);

  if (!roomData) return <div className="home-screen">로딩 중...</div>;

  const isHost = roomData.host === currentUser.uid;
  const userList = Object.values(roomData.users);
  const myData = roomData.users[currentUser.uid];

  const RoleRevealOverlay = () => {
    if (!showRoleReveal || !myData?.role) return null;
    const roleColor = myData.role === 'mafia' ? 'var(--accent-mafia)' : 'var(--accent-neon)';
    return (
      <div className="role-reveal-overlay">
        <div className="role-reveal-content">
          <div className="role-reveal-title">당신의 정체는...</div>
          <div className="role-reveal-name" style={{ color: roleColor }}>
            {myData.role.toUpperCase()}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', width: '100%' }}>
      <RoleRevealOverlay />
      <div style={{ padding: '16px', background: 'rgba(0,0,0,0.3)', borderBottom: '1px solid #334155', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
            <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>초대 코드 : {roomId}</span>
            {roomData.status !== 'waiting' && (
              <div className="game-info-badge">
                <span style={{ color: 'var(--accent-neon)' }}>Round {roomData.round || 1}</span>
              </div>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div style={{ color: 'var(--accent-neon)', fontWeight: 'bold' }}>
              {roomData.status === 'waiting' ? '대기 중' : 
               roomData.status === 'night' ? '밤 (Night)' : 
               roomData.status === 'day' ? '낮 (Day)' : 
               roomData.status === 'voting' ? '투표 (Voting)' : '게임 종료'}
            </div>
            {roomData.status === 'voting' && roomData.votingTimerStart && (
              <span style={{ color: 'var(--accent-mafia)', fontWeight: 'bold' }}>
                ({Math.max(0, Math.floor((30000 - (Date.now() - roomData.votingTimerStart)) / 1000))}s)
              </span>
            )}
            {roomData.status === 'day' && roomData.discussionTimerStart && (
              <span style={{ color: 'var(--accent-neon)', fontSize: '0.8rem' }}>
                ({Math.max(0, Math.floor((120000 - (Date.now() - roomData.discussionTimerStart)) / 1000))}s)
              </span>
            )}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
           <div style={{ fontSize: '0.9rem', color: myData.isAlive ? '#fff' : 'var(--text-muted)' }}>
             {myData.nickname} {myData.role && <span style={{ color: 'var(--accent-neon)' }}>({myData.role})</span>}
           </div>
           <button style={{ background: 'transparent', border: 'none', color: 'var(--accent-mafia)', cursor: 'pointer', fontSize: '0.8rem' }} onClick={leaveRoom}>나가기</button>
        </div>
      </div>

      {roomData.status === 'waiting' && (
        <div style={{ flex: 1, padding: '24px', overflowY: 'auto' }}>
          <h3 style={{ marginBottom: '16px', color: 'var(--text-muted)' }}>접속자 ({userList.length}명)</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '30px' }}>
            {userList.map(u => (
              <div key={u.uid} style={{ padding: '12px', background: 'rgba(255,255,255,0.05)', borderRadius: '8px', display: 'flex', justifyContent: 'space-between' }}>
                <span>{u.nickname}</span>
                {u.uid === roomData.host && <span style={{ color: 'var(--accent-neon)', fontSize: '0.8rem' }}>방장</span>}
              </div>
            ))}
          </div>
          
          {isHost ? (
            <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
              <button className="btn" style={{ flex: 1, borderColor: 'var(--text-muted)' }} onClick={async () => {
                const botIds = ['bot1', 'bot2', 'bot3'];
                const updates = {};
                botIds.forEach((id, i) => {
                  updates[`rooms/${roomId}/users/${id}`] = {
                    uid: id,
                    nickname: `테스트봇${i+1}`,
                    isAlive: true,
                    role: null,
                    isNPC: true
                  };
                });
                await update(ref(db), updates);
              }}>
                테스트 봇 추가 (3명)
              </button>
              <button className="btn" style={{ flex: 1 }} onClick={startGame}>
                게임 시작하기
              </button>
            </div>
          ) : (
            <div style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
              방장이 게임을 시작할 때까지 대기해주세요...
            </div>
          )}
        </div>
      )}

      {/* 게임 진행 화면 */}
      {roomData.status !== 'waiting' && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          
          {/* 시스템 메시지 (상단 고정 알림 형태) */}
          {roomData.systemMessage && (
            <div style={{ padding: '8px 16px', background: 'rgba(56, 189, 248, 0.1)', color: 'var(--accent-neon)', fontSize: '0.85rem', textAlign: 'center', borderBottom: '1px solid rgba(56, 189, 248, 0.1)' }}>
              📢 {roomData.systemMessage}
            </div>
          )}

          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <Chat roomData={roomData} roomId={roomId} />
            <RoleActions roomData={roomData} roomId={roomId} />
          </div>

          {/* 게임 로그 (하단 간단 기록) */}
          {roomData.logs && (
            <div className="log-panel">
              <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '1px' }}>Game History</div>
              <div className="scroller" style={{ maxHeight: '80px', fontSize: '0.8rem' }}>
                {Object.values(roomData.logs).sort((a,b) => b.timestamp - a.timestamp).map((log, i) => (
                  <div key={i} style={{ marginBottom: '2px', color: 'rgba(255,255,255,0.7)' }}>
                    • {log.text}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 결과 화면 시 재시작 옵션 (로그 아래) */}
          {roomData.status === 'result' && isHost && (
             <div style={{ padding: '16px', background: 'var(--panel-bg)', borderTop: '1px solid #334155' }}>
                <button className="btn" style={{ width: '100%' }} onClick={() => update(ref(db), { [`rooms/${roomId}/status`]: 'waiting', [`rooms/${roomId}/logs`]: null })}>새 게임 시작 (대기실로)</button>
             </div>
          )}
        </div>
      )}
    </div>
  );
}
