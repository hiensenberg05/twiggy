/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        bg: {
          DEFAULT: '#0c0c0e',
          elevated: '#141417',
          card: '#18181c',
          input: '#111114',
        },
        brand: {
          DEFAULT: '#f0264c',
          hover: '#d91d41',
          soft: 'rgba(240, 38, 76, 0.14)',
        },
        borderc: '#26262c',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
