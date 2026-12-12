/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#1c2422',
        paper: '#f3efe6',
        card: '#fffdf8',
        line: '#e4d9c6',
        brand: '#0e5e5b',
        branddark: '#0b3332',
        brass: '#a68445',
        moss: '#2d6a4f',
        clay: '#8d3b32',
      },
      fontFamily: {
        sans: ['Segoe UI', 'Candara', 'sans-serif'],
        serif: ['Palatino Linotype', 'Palatino', 'serif'],
      },
      boxShadow: {
        card: '0 1px 0 rgba(28, 36, 34, 0.04), 0 16px 40px rgba(28, 36, 34, 0.06)',
      },
    },
  },
  plugins: [],
};
