//=========This code for "Cache version bump and complete ERP asset list"=========
const CACHE_NAME = 'ke-tech-cache-v5.53'; // Cache-bust monitor.css + add GSPN-Synced Only toggle in PQA KPIs

// The essential files the app needs to load visually
const ASSETS_TO_CACHE = [
    './',
    './index.html',
    './css/style.css',
    './css/monitor.css',
    './css/worker_status.css',
    './js/core.js',
    './js/media.js',
    './js/offline_sync.js',
    './js/auth_nav.js',
    './js/history.js',
    './js/my_orders.js',
    './js/ticket_modal.js',
    './js/ticket_actions.js',
    './js/table_tools.js',
    './js/system.js',
    './js/warehouse.js',
    './js/monitor.js',
    './js/monitor-dashboard.js',
    './js/monitor-pqa.js',
    './js/callcenter.js',
    './js/settings.js',
    './tracking/tracking.html',
    './tracking/tracking.css',
    './tracking/tracking_bootstrap.js',
    './tracking/tracking_ai_shared.js',
    './tracking/tracking.js',
    './tracking/tracking_image_audit.js',
    './tracking/parts_catalog_sync.js',
    './tracking/tracking_orders_log.js',
    './tracking_mx/tracking_mx.html',
    './tracking_mx/tracking_mx.css',
    './tracking_mx/tracking_mx.js',
    './js/assignation.js',
    './js/myteam.js',
    './js/drivers_fleet.js',
    './js/bonuses.js',
    './js/telephony.js',
    './js/worker_status.js',
    './js/wallet_modal.js',
    './hr/hr.html',
    './hr/hr.css',
    './hr/hr.js',
    './js/gspn_sync.js',
    './js/gspn_parts.js',
    './js/shared_from_CollectorExtension/pricing_equations.js',
    './js/shared_from_CollectorExtension/part_keywords.js',
    './js/shared_from_CollectorExtension/branches.js',
    './js/shared_from_CollectorExtension/gspn_catalog.js',
    './manifest.json' 
];
// 1. Install the Service Worker and save the files to the phone's cache
self.addEventListener('install', (event) => {
    // Skip the waiting lifecycle to force the new service worker to activate immediately
    self.skipWaiting();
    
    event.waitUntil(
        caches.open(CACHE_NAME).then(async (cache) => {
            await Promise.all(
                ASSETS_TO_CACHE.map((url) =>
                    fetch(new Request(url, { cache: 'reload' }))
                        .then((resp) => (resp.ok ? cache.put(url, resp) : null))
                        .catch(() => null)
                )
            );
        })
    );
});

// 2. Activate Event: Wipes out old, stale caches & claims open tabs immediately
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames.map((cache) => {
                    if (cache !== CACHE_NAME) {
                        console.log('Clearing old cache:', cache);
                        return caches.delete(cache);
                    }
                })
            );
        }).then(() => self.clients.claim())
    );
});

// 3. Intercept ONLY GET requests for app assets (never intercept Supabase/OpenRouter API mutations)
self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = req.url || '';
    if (
        url.includes('/api/v1/telephony/') ||
        url.includes('supabase.co/rest/') ||
        url.includes('supabase.co/auth/') ||
        url.includes('supabase.co/storage/') ||
        url.includes('openrouter.ai/')
    ) {
        return;
    }
    const isSameOrigin = url.startsWith(self.location.origin);
    event.respondWith(
        fetch(req)
            .then((resp) => {
                if (isSameOrigin && resp && resp.ok && resp.type === 'basic') {
                    const copy = resp.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
                }
                return resp;
            })
            .catch(() => caches.match(req).then((cached) => cached || Response.error()))
    );
});
