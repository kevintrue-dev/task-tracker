import TaskBoard from './TaskBoard'
import './App.css'

function App() {
  return (
    <main className="app">
      <header>
        <h1>Task Tracker</h1>
        <p>React + TypeScript + Vite, with an Express API and Postgres.</p>
      </header>

      <TaskBoard />
    </main>
  )
}

export default App
