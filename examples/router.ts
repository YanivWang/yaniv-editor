import { createRouter, createWebHashHistory, type RouteRecordRaw } from "vue-router";

const routes: RouteRecordRaw[] = [
  {
    path: "/",
    name: "home",
    component: () => import("./pages/DemoHome.vue"),
  },
  {
    path: "/full-editor",
    name: "full-editor",
    component: () => import("./pages/FullEditorExample.vue"),
  },
  {
    path: "/inline-editor",
    name: "inline-editor",
    component: () => import("./pages/InlineEditorExample.vue"),
  },
  {
    path: "/inline-compose",
    name: "inline-compose",
    component: () => import("./pages/InlineComposeExample.vue"),
  },
  {
    path: "/multi-instance",
    name: "multi-instance",
    component: () => import("./pages/MultiInstanceExample.vue"),
  },
  {
    path: "/ecommerce-detail",
    name: "ecommerce-detail",
    component: () => import("./pages/EcommerceDetailExample.vue"),
  },
  {
    path: "/forum-comments",
    name: "forum-comments",
    component: () => import("./pages/ForumTopicCommentsExample.vue"),
  },
  {
    path: "/:pathMatch(.*)*",
    redirect: { name: "home" },
  },
];

export const router = createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior() {
    return { top: 0 };
  },
});
