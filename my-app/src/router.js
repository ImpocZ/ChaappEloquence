import { createRouter, createWebHistory } from "vue-router";

export default createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", component: () => import("./views/Landing.vue") },
    { path: "/about", component: () => import("./views/Info.vue") },
    { path: "/support", component: () => import("./views/Info.vue") },
    { path: "/join", component: () => import("./views/Join.vue") },
    {
      path: "/terms",
      alias: "/privacy",
      component: () => import("./views/Terms.vue"),
    },
    { path: "/chat", component: () => import("./views/ChatRoom.vue") },
  ],
  scrollBehavior(_to, _from, saved) {
    return saved ?? { top: 0 };
  },
});
