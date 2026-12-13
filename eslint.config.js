import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';
import { defineConfig, globalIgnores } from 'eslint/config';

const SERVER_FILES = ['app.ts', 'server.js', 'src/serverApplication/**/*.ts'];

export default defineConfig([
    globalIgnores(['dist']),
    {
        // The client: runs in the browser
        files: ['src/**/*.{ts,tsx}'],
        ignores: SERVER_FILES,
        extends: [
            js.configs.recommended,
            tseslint.configs.recommended,
            reactHooks.configs.flat.recommended,
            reactRefresh.configs.vite,
        ],
        languageOptions: {
            ecmaVersion: 2020,
            globals: globals.browser,
        }
    },
    {
        // The server and the build configuration: run in Node
        files: [...SERVER_FILES, 'vite.config.ts'],
        extends: [
            js.configs.recommended,
            tseslint.configs.recommended,
        ],
        languageOptions: {
            ecmaVersion: 2022,
            globals: globals.node,
        }
    }
]);
