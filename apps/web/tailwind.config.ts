import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: 'var(--ink)',
        'ink-soft': 'var(--ink-soft)',
        paper: 'var(--paper)',
        surface: 'var(--surface)',
        line: 'var(--line)',
        brand: 'var(--brand)',
        'brand-ink': 'var(--brand-ink)',
        accent: 'var(--accent)',
        'triage-red': 'var(--red)',
        'triage-red-bg': 'var(--red-bg)',
        'triage-yellow': 'var(--yellow)',
        'triage-yellow-bg': 'var(--yellow-bg)',
        'triage-green': 'var(--green)',
        'triage-green-bg': 'var(--green-bg)',
        info: 'var(--info)',
      },
      fontFamily: {
        sans: ['"Noto Sans"', '"Noto Sans Devanagari"', '"Noto Sans Telugu"', 'system-ui', 'sans-serif'],
      },
      borderRadius: {
        input: '6px',
        panel: '10px',
        chip: '999px',
      },
    },
  },
  plugins: [],
};

export default config;
