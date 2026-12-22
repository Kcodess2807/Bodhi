"use client"

import { useEffect, useRef } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { SignInButton, useAuth, useUser } from "@clerk/nextjs"
import { Menu } from "lucide-react"
import { cn } from "@/lib/utils"

const LINKS = [
  { href: "/interview", label: "Interview" },
  { href: "/interview/demo", label: "Practice" },
  { href: "/companies", label: "Companies" },
  { href: "/roles", label: "Roles" },
  { href: "/resumes", label: "Resumes" },
]

export default function Navbar() {
  const { isSignedIn } = useAuth()
  const { user } = useUser()
  const pathname = usePathname()
  const menu = useRef<HTMLDivElement>(null)

  useEffect(() => {
    menu.current?.hidePopover()
  }, [pathname])

  const link = (href: string) =>
    cn(
      "rounded-full px-4 py-1.5 text-sm font-medium",
      pathname === href ? "bg-[#37322F]/10 text-[#37322F]" : "text-[#37322F]/75 hover:bg-[#37322F]/5 hover:text-[#37322F]"
    )

  return (
    <nav aria-label="Main" className="fixed inset-x-0 top-0 z-50 flex justify-center px-4 py-4 font-sans">
      <div className="flex h-14 w-full max-w-[900px] items-center justify-between rounded-full border border-white/50 bg-white/80 px-5 shadow-[0_4px_12px_rgba(0,0,0,0.08),0_8px_32px_rgba(0,0,0,0.04)] backdrop-blur-xl backdrop-saturate-150">
        <Link href="/" className="text-xl font-bold tracking-tight text-[#37322F]">Bodhi</Link>

        {isSignedIn && (
          <div className="hidden items-center gap-1 md:flex">
            {LINKS.map(({ href, label }) => (
              <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined} className={link(href)}>
                {label}
              </Link>
            ))}
          </div>
        )}

        {isSignedIn ? (
          <div className="flex items-center gap-2">
            <button
              popoverTarget="nav-menu" aria-label="Menu"
              className="grid size-10 place-items-center rounded-full text-[#37322F] hover:bg-[#37322F]/5 md:hidden"
            >
              <Menu className="size-5" />
            </button>
            <Link
              href="/profile" aria-label="Your profile"
              className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-full border border-white bg-[#37322F]/10"
            >
              {user?.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- small avatar from Clerk's CDN
                <img src={user.imageUrl} alt="" className="size-full object-cover" />
              ) : (
                <span className="text-xs font-bold uppercase text-[#37322F]">{user?.firstName?.charAt(0) ?? "?"}</span>
              )}
            </Link>
          </div>
        ) : (
          <SignInButton mode="modal">
            <button className="h-9 rounded-full bg-[#37322F] px-4 text-sm font-medium text-white hover:bg-[#1F1C1A]">
              Sign in
            </button>
          </SignInButton>
        )}
      </div>

      <div
        ref={menu} id="nav-menu" popover="auto"
        className="inset-auto top-20 right-4 m-0 w-52 rounded-2xl border border-[#37322F]/10 bg-white p-2 shadow-xl"
      >
        {LINKS.map(({ href, label }) => (
          <Link key={href} href={href} className={cn(link(href), "block rounded-lg py-2.5")}>{label}</Link>
        ))}
      </div>
    </nav>
  )
}
