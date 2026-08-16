// Compiled, purged replacement for the Tailwind Play CDN + inline
// `tailwind.config` script that index.html / fit-match.html / policy.html
// used to load at runtime. Theme values copied verbatim from those pages'
// (identical) inline config blocks. Output: public/assets/tailwind-light.css
// (see the build:tailwind script in package.json).
module.exports = {
  content: ['./public/index.html', './public/fit-match.html', './public/policy.html', './public/assets/*.js'],
  theme: {
    extend: {
      colors: {
        primary: '#5A2A56',
        'primary-container': '#7A3F72',
        'deep-aubergine': '#3D1A3A',
        secondary: '#C9A36B',
        'secondary-fixed-dim': '#C9A36B',
        'secondary-fixed': '#E8D4B0',
        'on-secondary-fixed': '#3D1A3A',
        'on-secondary': '#3D1A3A',
        'soft-sand': '#F7EFE4',
        'golden-beige': '#E3CBA8',
        surface: '#FDF9F4',
        'on-surface': '#2B1A29',
        'on-surface-variant': '#705C6E',
        'on-primary': '#FDF9F4',
        'on-primary-container': '#F4E8EF',
        error: '#C0455A',
      },
      fontFamily: {
        aptos: ['Hanken Grotesk', 'sans-serif'],
      },
    },
  },
  plugins: [require('@tailwindcss/forms'), require('@tailwindcss/container-queries')],
};
