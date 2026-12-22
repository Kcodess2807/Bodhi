/** The faint grid and soft orbs behind every page. Parent needs `relative overflow-hidden`. */
export default function PageBackdrop() {
  return (
    <div aria-hidden className="absolute inset-0 overflow-hidden pointer-events-none">
      <div
        className="absolute inset-0 opacity-[0.03]"
        style={{
          backgroundImage:
            "linear-gradient(to right, #37322F 1px, transparent 1px), linear-gradient(to bottom, #37322F 1px, transparent 1px)",
          backgroundSize: "60px 60px",
        }}
      />
      <div className="absolute top-0 left-1/4 w-96 h-96 bg-[#E8E3DF] rounded-full mix-blend-multiply blur-3xl opacity-30 animate-float" />
      <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-[#DED9D5] rounded-full mix-blend-multiply blur-3xl opacity-30 animate-float [animation-delay:2s]" />
    </div>
  )
}
