import globals from 'globals';

export default [
  {ignores:['scripts/legacy/**','public/**','private-preview/**','private-deploy/**','dist-cloud/**','dist-worker/**']},
  {
    files:['src/**/*.{js,mjs}','backend/**/*.{js,mjs}','scripts/**/*.{js,mjs}','tests/**/*.{js,mjs}','eslint.config.js'],
    languageOptions:{
      ecmaVersion:'latest',sourceType:'module',
      globals:{...globals.browser,...globals.node,...globals.worker,...globals.serviceworker},
    },
    rules:{'no-undef':'error'},
  },
];
