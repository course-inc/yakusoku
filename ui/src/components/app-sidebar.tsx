import type { ReactNode } from 'react'
import { BarChart3, BookOpen, ExternalLink, FilePlus2, FileText, Image, List, LogOut, Mail, MessagesSquare, Repeat } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar'
import { navigate, routePath } from '@/navigate'

type Item = { route: string; label: string; icon: ReactNode; active: (route: string) => boolean }

const WORK: Item[] = [
  { route: '', label: '請求の一覧', icon: <List />, active: route => route === '' || route.startsWith('fees/') },
  { route: 'new', label: '請求を作る', icon: <FilePlus2 />, active: route => route === 'new' },
  { route: 'results', label: '月次実績', icon: <BarChart3 />, active: route => route === 'results' },
]

const SETTINGS: Item[] = [
  { route: 'weekly-email', label: '週次メール', icon: <Mail />, active: route => route === 'weekly-email' },
  { route: 'templates', label: '文面の雛形', icon: <FileText />, active: route => route === 'templates' },
  { route: 'payment-page', label: '支払いページのロゴ', icon: <Image />, active: route => route === 'payment-page' },
]

const USER_GUIDE_URL = 'https://planetlibrary.txcloud.app/public/course/yakusoku_user_guide'

const DEMO_OUTBOX: Item = {
  route: 'demo/outbox',
  label: '送ったSMS・メール',
  icon: <MessagesSquare />,
  active: route => route === 'demo/outbox',
}

/** The signed-in screens: menu on the left, the page on the right. */
export function AppShell({ route, tenantName, userName, demo, showOutbox, onSwitchTenant, onSignOut, banner, children }: {
  route: string
  tenantName: string
  userName: string
  demo: boolean
  showOutbox: boolean
  onSwitchTenant?: () => void
  onSignOut: () => void
  banner?: ReactNode
  children: ReactNode
}) {
  return (
    <SidebarProvider>
      <Sidebar className="screen-only">
        <SidebarHeader className="gap-1 px-4 py-3">
          <a
            href={routePath('')}
            className="font-bold text-foreground no-underline"
            onClick={event => {
              event.preventDefault()
              navigate('')
            }}
          >
            キャンセル料
          </a>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span className="truncate">{tenantName}</span>
            {demo ? <Badge variant="outline">デモ</Badge> : null}
          </div>
        </SidebarHeader>
        <SidebarContent>
          <Group label="キャンセル料" items={WORK} route={route} />
          <Group label="設定" items={SETTINGS} route={route} />
          {showOutbox ? <Group label="デモ" items={[DEMO_OUTBOX]} route={route} /> : null}
        </SidebarContent>
        <SidebarFooter>
          <p className="truncate px-2 text-sm text-muted-foreground">{userName}</p>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton render={<a href={USER_GUIDE_URL} target="_blank" rel="noreferrer" />}>
                <BookOpen />
                <span>ユーザーガイド</span>
                <ExternalLink className="ml-auto" />
              </SidebarMenuButton>
            </SidebarMenuItem>
            {onSwitchTenant ? (
              <SidebarMenuItem>
                <SidebarMenuButton onClick={onSwitchTenant}><Repeat />テナント切替</SidebarMenuButton>
              </SidebarMenuItem>
            ) : null}
            <SidebarMenuItem>
              <SidebarMenuButton onClick={onSignOut}><LogOut />{demo ? 'デモを終わる' : 'ログアウト'}</SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="min-w-0">
        <header className="screen-only flex items-center gap-2 border-b bg-card px-4 py-2.5 md:hidden">
          <SidebarTrigger />
          <span className="font-bold">キャンセル料</span>
          <span className="truncate text-sm text-muted-foreground">{tenantName}</span>
        </header>
        {banner}
        {children}
      </SidebarInset>
    </SidebarProvider>
  )
}

function Group({ label, items, route }: { label: string; items: Item[]; route: string }) {
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {items.map(item => <MenuLink key={item.route} item={item} route={route} />)}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

function MenuLink({ item, route }: { item: Item; route: string }) {
  const { isMobile, setOpenMobile } = useSidebar()
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={item.active(route)}
        render={(
          <a
            href={routePath(item.route)}
            onClick={event => {
              // Keep ctrl/cmd-click opening a new tab.
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
              event.preventDefault()
              navigate(item.route)
              if (isMobile) setOpenMobile(false)
            }}
          />
        )}
      >
        {item.icon}
        <span>{item.label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}
