import { create } from 'zustand';

const useStore = create((set) => ({
  currentUser: null, // { uid, nickname }
  currentRoom: null, // roomId string
  roomKey: null, // Firebase room key

  setCurrentUser: (user) => set({ currentUser: user }),
  setCurrentRoom: (roomId) => set({ currentRoom: roomId }),
  setRoomKey: (key) => set({ roomKey: key }),
  reset: () => set({ currentUser: null, currentRoom: null, roomKey: null })
}));

export default useStore;
