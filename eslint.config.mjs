import eslint from "@eslint/js";

export default [
  {
    ignores: [
      "**/*.ts",
      "**/*.tsx",
      ".next/**",
      ".vinext/**",
      ".venv-build/**",
      ".wrangler/**",
      "dist/**",
      "node_modules/**",
      "python/**",
      "public/**",
    ],
  },
  eslint.configs.recommended,
  {
    files: ["**/*.{js,mjs}"],
    rules: {
      "no-undef": "off",
    },
  },
];
