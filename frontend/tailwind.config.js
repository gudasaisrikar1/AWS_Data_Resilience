/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"Google Sans"',
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          '"Segoe UI"',
          "sans-serif",
        ],
        mono: [
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "Monaco",
          "Consolas",
          '"Liberation Mono"',
          '"Courier New"',
          "monospace",
        ],
      },
      colors: {
        bg: "#0b0908",
        surface: "#121010",
        "surface-2": "#191514",
        raised: "#211b19",
        line: "rgba(255, 236, 224, 0.078)",
        "line-strong": "rgba(255, 236, 224, 0.141)",
        fg: "#f3ede8",
        muted: "#a89e97",
        faint: "#746a64",
        accent: {
          DEFAULT: "#ff7a45",
          2: "#ffb547",
          3: "#ff4d6d",
        },
        ok: "#86e0b0",
      },
      borderColor: {
        DEFAULT: "rgba(255, 236, 224, 0.078)",
      },
      borderRadius: {
        control: "14px",
        "control-lg": "16px",
        card: "24px",
        "card-sm": "18px",
        window: "20px",
      },
      boxShadow: {
        glow: "0 30px 80px -20px rgba(0, 0, 0, 0.7)",
        "accent-glow": "0 40px 80px -40px rgba(255, 122, 69, 0.35)",
      },
    },
  },
  plugins: [],
};
