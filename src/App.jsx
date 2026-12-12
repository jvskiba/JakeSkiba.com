import { BrowserRouter, Routes, Route, Outlet } from "react-router-dom"
import Navbar from "./components/Navbar"
import Footer from "./components/Footer"
import Home from "./pages/Home"
import Resume from "./pages/Resume"
import Projects from "./pages/Projects"
import Tetris from "./pages/Tetris"
import Flappy_Bird from "./pages/Flappy_Bird"
import LogoBackground from './components/LogoBackground.jsx';
import myLogo from '/jvs_logo.png';
import BowlingDashboard from "./pages/bowlingDashboard.jsx";

function Layout() {
  return (
    <LogoBackground 
            logoUrl={myLogo}
            logoSize={36}   
            spacing={75}    
            opacity={0.03}
          >
      <div className="app-container">
        <Navbar />
        <main className="app-main">
          <Outlet />
        </main>
        <Footer />
      </div>
    </LogoBackground>
  )
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<Home />} />
          <Route path="/resume" element={<Resume />} />
          <Route path="/cv" element={<Resume />} />
          <Route path="/projects" element={<Projects />} />
          <Route path="/tetris" element={<Tetris />} />
          <Route path="/flappy_bird" element={<Flappy_Bird />} />
          <Route path="/bowling" element={<BowlingDashboard />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}

export default App