// 홈 화면 설치용 최소 서비스 워커 (오프라인 데이터는 Firestore 캐시가 맡음)
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
