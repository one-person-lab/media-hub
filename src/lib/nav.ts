import type { Component } from 'vue'
import { ChartLine as IconChartLine, Images as IconImages, LayoutDashboard as IconLayoutDashboard, Library as IconLibrary, Lightbulb as IconLightbulb, MessageCircleMore as IconMessageCircleMore, PenLine as IconPenLine, Puzzle as IconPuzzle, Tag as IconTag, Users as IconUsers } from 'lucide-vue-next'

export interface NavChild {
  id: string
  label: string
}

export interface NavItem extends NavChild {
  icon: Component
  tone: string
  children?: NavChild[]
  
  group?: string
}


export const navItems: NavItem[] = [
  { id: 'chat', label: 'nav.chat', icon: IconMessageCircleMore, tone: 'bg-neo-yellow' },
  { id: 'board', label: 'nav.board', icon: IconLayoutDashboard, tone: 'bg-neo-yellow', group: 'nav.groupFlow' },
  {
    
    id: 'inspiration',
    label: 'nav.inspiration',
    icon: IconLightbulb,
    tone: 'bg-neo-green',
    group: 'nav.groupFlow',
    children: [
      { id: 'inspiration', label: 'nav.lib' },
      { id: 'viral', label: 'nav.viral' },
      { id: 'hot-radar', label: 'nav.hotRadar' },
      { id: 'benchmarks', label: 'nav.benchmarks' },
      { id: 'favorites', label: 'nav.favorites' },
    ],
  },
  {
    
    
    id: 'studio-image',
    label: 'nav.create',
    icon: IconPenLine,
    tone: 'bg-neo-purple',
    group: 'nav.groupFlow',
    
    
    
    children: [
      { id: 'studio-image', label: 'nav.studioImage' },
      { id: 'studio-video', label: 'nav.studioVideo' },
      { id: 'delegation', label: 'nav.delegation' },
      { id: 'calendar', label: 'nav.calendar' },
      { id: 'history', label: 'nav.history' },
    ],
  },
  { id: 'analytics', label: 'nav.analytics', icon: IconChartLine, tone: 'bg-neo-green', group: 'nav.groupFlow' },
  
  { id: 'accounts', label: 'nav.auth', icon: IconUsers, tone: 'bg-neo-blue', group: 'nav.groupAssets' },
  { id: 'products', label: 'nav.products', icon: IconTag, tone: 'bg-neo-blue', group: 'nav.groupAssets' },
  {
    
    
    id: 'skills',
    label: 'nav.skills',
    icon: IconLibrary,
    tone: 'bg-neo-blue',
    group: 'nav.groupAssets',
  },
  {
    
    
    id: 'material-image',
    label: 'nav.material',
    icon: IconImages,
    tone: 'bg-neo-purple',
    group: 'nav.groupAssets',
    children: [
      { id: 'material-image', label: 'nav.materialImage' },
      { id: 'material-video', label: 'nav.materialVideo' },
      { id: 'material-cover', label: 'nav.materialCover' },
    ],
  },
  {
    
    id: 'plugin',
    label: 'nav.plugin',
    icon: IconPuzzle,
    tone: 'bg-neo-blue',
    group: 'nav.groupAssets',
    children: [
      { id: 'plugin', label: 'nav.agentPlugin' },
      { id: 'collect-guide', label: 'nav.collectPlugin' },
    ],
  },
]


export const navOf = (view: string): NavItem | null =>
  navItems.find((n) => n.id === view || n.children?.some((c) => c.id === view)) || null


export const tabsOf = (view: string): NavChild[] | null => {
  const n = navOf(view)
  return n?.children && n.children.length > 1 ? n.children : null
}
