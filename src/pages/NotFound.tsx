import { Link } from "react-router-dom";
import { TopBar } from "../components/Layout";

export default function NotFound() {
  return (
    <div className="min-h-screen">
      <TopBar />
      <div className="mx-auto max-w-md px-4 py-24 text-center">
        <p className="font-display text-6xl text-good-bright">404</p>
        <h1 className="mt-4 font-display text-2xl text-mist-100">This square is empty</h1>
        <p className="mt-2 text-mist-300">The page you're looking for doesn't exist or was moved.</p>
        <Link to="/" className="mt-8 inline-flex h-11 items-center rounded-lg bg-good px-5 font-semibold text-ink-950 hover:bg-good-bright">
          Back to the start
        </Link>
      </div>
    </div>
  );
}
