// Compiled, purged replacement for the Tailwind Play CDN + inline
// `tailwind.config` script that contact.html / vault.html used to load at
// runtime. Theme values copied verbatim from those pages' (identical)
// inline config blocks — this is a genuinely different palette from
// tailwind.light.config.js (dark plum surface vs. cream), not a typo.
// Output: public/assets/tailwind-dark.css (see the build:tailwind script
// in package.json).
module.exports = {
  content: ['./public/contact.html', './public/vault.html', './public/assets/*.js'],
  theme: {
    extend: {
      colors: {
        primary: '#5f2859',
        'primary-container': '#7A3F72',
        'deep-aubergine': '#3D1A38',
        secondary: '#C9A36B',
        'secondary-fixed-dim': '#C9A36B',
        'secondary-fixed': '#efe0cd',
        'on-secondary-fixed': '#453c2e',
        'on-secondary': '#453c2e',
        'soft-sand': '#efe0cd',
        'golden-beige': '#fdd397',
        surface: '#3D1A38',
        'on-surface': '#efe0cd',
        'on-surface-variant': '#EADBC8',
        'on-primary': '#efe0cd',
        'on-primary-container': '#efe0cd',
        error: '#C0455A',
      },
      fontFamily: {
        aptos: ['Hanken Grotesk', 'sans-serif'],
      },
    },
  },
  plugins: [require('@tailwindcss/forms'), require('@tailwindcss/container-queries')],
};
