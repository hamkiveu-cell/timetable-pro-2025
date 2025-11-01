// Replace with YOUR Firebase config (Step 5)
import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { getAuth } from 'firebase/auth';

const firebaseConfig = {
  apiKey: "AIzaSyDJjyoVbTqfPefMv2BxPtjwQ4NT6xNTLqA",
  authDomain: "timetable-pro-2025.firebaseapp.com",
  projectId: "timetable-pro-2025",
  storageBucket: "timetable-pro-2025.firebasestorage.app",
  messagingSenderId: "701327372743",
  appId: "1:701327372743:web:a7253f7371e903d35629e2"
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);