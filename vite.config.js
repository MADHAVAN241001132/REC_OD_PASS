import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'node:path';
export default defineConfig({
    plugins: [
        react(),
        VitePWA({
            strategies: 'injectManifest',
            srcDir: 'src',
            filename: 'sw.ts',
            registerType: 'prompt',
            includeAssets: [
                'branding/rec-logo.png',
                'icons/icon-192.png',
                'icons/icon-512.png',
                'icons/icon-maskable-512.png',
                'icons/apple-touch-icon.png',
            ],
            manifest: {
                name: 'PassProof — REC Smart OD Pass System',
                short_name: 'PassProof',
                description: 'Smart On-Duty Pass Management System for Rajalakshmi Engineering College',
                start_url: '/',
                scope: '/',
                display: 'standalone',
                orientation: 'portrait-primary',
                theme_color: '#681B91',
                background_color: '#F3F3F3',
                categories: ['education', 'productivity'],
                icons: [
                    {
                        src: '/icons/icon-192.png',
                        sizes: '192x192',
                        type: 'image/png',
                        purpose: 'any',
                    },
                    {
                        src: '/icons/icon-512.png',
                        sizes: '512x512',
                        type: 'image/png',
                        purpose: 'any',
                    },
                    {
                        src: '/icons/icon-maskable-512.png',
                        sizes: '512x512',
                        type: 'image/png',
                        purpose: 'maskable',
                    },
                ],
            },
            injectManifest: {
                globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
                maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
            },
            devOptions: {
                enabled: false,
            },
        }),
    ],
    resolve: {
        alias: {
            '@': path.resolve(__dirname, './src'),
        },
    },
    build: {
        rollupOptions: {
            output: {
                manualChunks: {
                    vendor: ['react', 'react-dom', 'react-router-dom'],
                    query: ['@tanstack/react-query'],
                    supabase: ['@supabase/supabase-js'],
                    charts: ['recharts'],
                    excel: ['exceljs'],
                    pdf: ['jspdf', 'jspdf-autotable'],
                    qr: ['html5-qrcode', 'qrcode', 'qrcode.react'],
                },
            },
        },
    },
});
