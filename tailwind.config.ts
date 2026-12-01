import type { Config } from 'tailwindcss';
import tailwindcssAnimate from 'tailwindcss-animate';

const config: Config = {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // REC PassProof Stitch Authoritative Design Tokens
        'primary': '#4c0070',
        'on-primary': '#ffffff',
        'primary-container': '#681b91',
        'on-primary-container': '#db96ff',
        'primary-fixed': '#f5d9ff',
        'primary-fixed-dim': '#e7b4ff',
        'on-primary-fixed': '#30004a',
        'on-primary-fixed-variant': '#6b1f94',

        'secondary': '#795900',
        'on-secondary': '#ffffff',
        'secondary-container': '#fccb59',
        'on-secondary-container': '#735500',
        'secondary-fixed': '#ffdf9e',
        'secondary-fixed-dim': '#f0c04f',
        'rec-gold': '#E9B949',
        'rec-purple': '#681B91',
        'rec-lavender': '#F3E8FA',

        'tertiary': '#312b38',
        'on-tertiary': '#ffffff',
        'tertiary-container': '#48414f',
        'tertiary-fixed': '#e9dff0',
        'tertiary-fixed-dim': '#cdc3d4',

        'surface': '#fcf9f8',
        'surface-bright': '#fcf9f8',
        'surface-dim': '#dcd9d9',
        'surface-container-lowest': '#ffffff',
        'surface-container-low': '#f6f3f2',
        'surface-container': '#f0eded',
        'surface-container-high': '#eae7e7',
        'surface-container-highest': '#e4e2e1',
        'surface-white': '#FFFFFF',
        'canvas-base': '#F3F3F3',

        'on-surface': '#1b1c1c',
        'on-surface-variant': '#4d4351',
        'text-primary': '#252525',
        'text-muted': '#6E6E6E',
        'outline': '#7f7382',
        'outline-variant': '#d0c2d2',
        'border-subtle': '#E5E5E5',

        'status-approved': '#1E7E34',
        'status-pending': '#B78103',
        'status-rejected': '#D32F2F',
        'error': '#ba1a1a',
        'error-container': '#ffdad6',
        'on-error': '#ffffff',
        'on-error-container': '#93000a',
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        jakarta: ['"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
        inter: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['Inter', 'ui-monospace', 'monospace'],
      },
      borderRadius: {
        sm: '0.25rem',
        DEFAULT: '0.5rem',
        md: '0.75rem',
        lg: '1rem',
        xl: '1.5rem',
      },
      boxShadow: {
        'rec-card': '0 1px 3px rgba(37, 37, 37, 0.05), 0 1px 2px rgba(104, 27, 145, 0.04)',
        'rec-elevated': '0 4px 16px rgba(104, 27, 145, 0.08)',
        'rec-pass': '0 4px 20px rgba(104, 27, 145, 0.10)',
        'rec-cta': '0 4px 16px rgba(104, 27, 145, 0.18)',
      },
    },
  },
  plugins: [tailwindcssAnimate],
};

export default config;
