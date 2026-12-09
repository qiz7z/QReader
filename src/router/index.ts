import { createRouter, createWebHistory } from 'vue-router'
import LibraryView from '@/views/LibraryView.vue'
import HomeView from '@/views/HomeView.vue'
import GuestView from '@/views/GuestView.vue'
import { getActiveGuest } from '@/services/GuestService'
import { StorageService } from '@/services/StorageService'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'home',
      component: HomeView,
    },
    {
      path: '/library',
      name: 'library',
      component: LibraryView,
    },
    {
      path: '/reader/:id',
      redirect: (to) => `/book/${to.params.id}`,
    },
    {
      path: '/book/:id',
      name: 'reader',
      component: () => import('@/views/ReaderView.vue'),
    },
    {
      path: '/settings',
      name: 'settings',
      component: () => import('@/views/SettingsView.vue'),
    },
    { path: '/guest', name: 'guest', component: GuestView },
  ],
})

router.beforeEach(async (to) => {
  const guest = getActiveGuest()
  if (!guest && to.name !== 'guest') return { name: 'guest' }
  if (guest) await StorageService.setProfile(guest.id)
})

export default router
