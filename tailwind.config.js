/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: { 950: "#0b0f17", 900: "#0f1521", 850: "#131a28", 800: "#182031", 700: "#212b40", 600: "#2c3852", 500: "#3d4a68" },
        mist: { 100: "#e8ecf4", 200: "#c9d1e0", 300: "#9aa6bd", 400: "#717e98" },
        good: { DEFAULT: "#3fb67a", soft: "#1c3a2d", bright: "#5fd394" },
        bad: { DEFAULT: "#e2555b", soft: "#3d1f25" },
        gold: { DEFAULT: "#d9b26a", soft: "#3a3020" },
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "Segoe UI", "sans-serif"],
        display: ["'Fraunces'", "Georgia", "serif"],
        mono: ["'JetBrains Mono'", "ui-monospace", "Consolas", "monospace"],
      },
      boxShadow: { card: "0 1px 0 rgba(255,255,255,0.03) inset, 0 10px 30px -12px rgba(0,0,0,0.6)" },
      keyframes: {
        shake: { "0%,100%": { transform: "translateX(0)" }, "20%,60%": { transform: "translateX(-6px)" }, "40%,80%": { transform: "translateX(6px)" } },
        pop: { "0%": { transform: "scale(.96)", opacity: "0" }, "100%": { transform: "scale(1)", opacity: "1" } },
      },
      animation: { shake: "shake .35s ease-in-out", pop: "pop .18s ease-out" },
    },
  },
  plugins: [],
};
