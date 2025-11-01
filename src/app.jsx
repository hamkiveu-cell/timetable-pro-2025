import React from 'react';
import TimetableScheduler from './components/TimetableScheduler';
import './index.css';  // Tailwind

function App() {
  return (
    <div className="min-h-screen bg-gray-50">
      <TimetableScheduler />
    </div>
  );
}

export default App;