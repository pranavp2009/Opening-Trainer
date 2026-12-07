import { Navigate, Route, Routes } from "react-router-dom";
import { RedirectIfAuthed, RequireAuth } from "./lib/auth";
import { AppLayout } from "./components/Layout";
import Landing from "./pages/Landing";
import { ForgotPasswordPage, LoginPage, SignupPage } from "./pages/Auth";
import Dashboard from "./pages/Dashboard";
import CreateStudy from "./pages/CreateStudy";
import EditStudy from "./pages/EditStudy";
import StudyPage from "./pages/Study";
import TrainPage from "./pages/Train";
import PositionTraining from "./pages/PositionTraining";
import InsightsPage from "./pages/Insights";
import Profile from "./pages/Profile";
import NotFound from "./pages/NotFound";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<RedirectIfAuthed><LoginPage /></RedirectIfAuthed>} />
      <Route path="/signup" element={<RedirectIfAuthed><SignupPage /></RedirectIfAuthed>} />
      <Route path="/forgot-password" element={<RedirectIfAuthed><ForgotPasswordPage /></RedirectIfAuthed>} />
      <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/studies/new" element={<CreateStudy />} />
        <Route path="/studies/:id" element={<StudyPage />} />
        <Route path="/studies/:id/edit" element={<EditStudy />} />
        <Route path="/studies/:id/insights" element={<InsightsPage />} />
        <Route path="/profile" element={<Profile />} />
      </Route>
      <Route path="/studies/:id/train" element={<RequireAuth><TrainPage /></RequireAuth>} />
      <Route path="/studies/:id/positions" element={<RequireAuth><PositionTraining /></RequireAuth>} />
      <Route path="/home" element={<Navigate to="/dashboard" replace />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
