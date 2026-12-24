import { useRef, useState } from "react"
import { CameraIcon, MousePointerClickIcon, PenLineIcon, PlayIcon, SquareIcon, VideoIcon } from "lucide-react"
import { toast } from "sonner"
import { cn } from "cn"

import { HelvetyMark } from "@/components/helvety-mark"
import { LiveCursorPreview } from "@/components/live-cursor-preview"
import { describeHotkey, HotkeyKeys, Key } from "@/components/tour/hotkey-keys"
import { TourScene } from "@/components/tour/tour-scene"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import { useLiveCursor } from "@/hooks/use-live-cursor"
import { useScreenVideo } from "@/hooks/use-screen-video"
import { errorMessage, startSession } from "@/lib/api"
import { activeHotkey } from "@/lib/hotkeys"
import { IS_WINDOWS } from "@/lib/platform"
import type { AppSettings, LiveDrawModifier, SessionKind } from "@/lib/types"

type StepId = "welcome" | SessionKind | "done"

const STEPS: readonly StepId[] = IS_WINDOWS
  ? ["welcome", "screenshot", "screenVideo", "liveDraw", "liveCursor", "done"]
  : ["welcome", "screenshot", "liveDraw", "done"]

const TOOLS: Record<SessionKind, { name: string; summary: string; icon: typeof CameraIcon }> = {
  screenshot: {
    name: "Screenshot",
    summary: "Freeze the screen and capture any part of it.",
    icon: CameraIcon,
  },
  screenVideo: {
    name: "Screen Video",
    summary: "Record a window or area as a small video to share.",
    icon: VideoIcon,
  },
  liveDraw: {
    name: "Live Draw",
    summary: "Draw on top of everything on your screen.",
    icon: PenLineIcon,
  },
  liveCursor: {
    name: "Live Cursor",
    summary: "Make your cursor and clicks easy to follow.",
    icon: MousePointerClickIcon,
  },
}

const MODIFIER_KEYS: Record<Exclude<LiveDrawModifier, "none">, string> = {
  shift: "Shift",
  control: "Ctrl",
  alt: "Alt",
  win: "Win",
}

/** Introduces the tools, their hotkeys, and how to leave them. Mount it to start at the first step. */
export function WelcomeTour({
  settings,
  onChange,
  onClose,
}: {
  settings: AppSettings
  onChange: (settings: AppSettings) => Promise<AppSettings>
  onClose: () => void
}) {
  const [index, setIndex] = useState(0)
  const nextRef = useRef<HTMLButtonElement>(null)
  const step = STEPS[index]
  const isLast = index === STEPS.length - 1

  function go(to: number) {
    setIndex(Math.min(STEPS.length - 1, Math.max(0, to)))
    // The button that was used can be gone in the next step.
    nextRef.current?.focus()
  }

  return (
    <Dialog
      open
      // A click next to the tour should not end it for good.
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        initialFocus={nextRef}
        className="max-h-[calc(100svh-2rem)] grid-rows-[minmax(0,1fr)_auto] overflow-hidden sm:max-w-lg"
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") go(index + 1)
          else if (event.key === "ArrowLeft") go(index - 1)
        }}
      >
        <div aria-live="polite" className="min-h-[min(27.5rem,100svh-8rem)] overflow-y-auto p-px">
          <div
            key={step}
            className="flex min-h-full flex-col gap-4 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300"
          >
            {step === "welcome" ? (
              <WelcomeStep settings={settings} />
            ) : step === "done" ? (
              <DoneStep settings={settings} onChange={onChange} />
            ) : (
              <ToolStep kind={step} settings={settings} />
            )}
          </div>
        </div>
        <div className="-mx-4 -mb-4 flex items-center gap-2 border-t bg-muted/50 p-4">
          <div role="img" aria-label={`Step ${index + 1} of ${STEPS.length}`} className="flex gap-1.5">
            {STEPS.map((id, position) => (
              <span
                key={id}
                className={cn(
                  "h-1.5 rounded-full transition-all",
                  position === index ? "w-5 bg-foreground" : "w-1.5 bg-foreground/25",
                )}
              />
            ))}
          </div>
          <div className="ml-auto flex gap-2">
            {index === 0 ? (
              <Button variant="ghost" onClick={onClose}>
                Skip
              </Button>
            ) : (
              <Button variant="ghost" onClick={() => go(index - 1)}>
                Back
              </Button>
            )}
            <Button ref={nextRef} onClick={() => (isLast ? onClose() : go(index + 1))}>
              {isLast ? "Done" : index === 0 ? "Take the tour" : "Next"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function WelcomeStep({ settings }: { settings: AppSettings }) {
  const kinds = STEPS.filter((id): id is SessionKind => id in TOOLS)
  return (
    <>
      <div className="flex flex-col items-center gap-3 pt-4 text-center">
        <HelvetyMark className="size-12 rounded-lg" />
        <div className="flex flex-col gap-1.5">
          <DialogTitle className="text-xl">Welcome to Screen Tools</DialogTitle>
          <DialogDescription>
            {IS_WINDOWS
              ? "Start any tool from anywhere with its hotkey."
              : "Start any tool from the sidebar or the tray menu."}
          </DialogDescription>
        </div>
      </div>
      <ul className="flex flex-col gap-2">
        {kinds.map((kind) => {
          const { name, summary, icon: Icon } = TOOLS[kind]
          const hotkey = activeHotkey(settings, kind)
          return (
            <li key={kind} className="flex items-center gap-3 rounded-lg p-3 ring-1 ring-border">
              <Icon className="size-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{name}</p>
                <p className="text-xs text-muted-foreground">{summary}</p>
              </div>
              {hotkey ? <HotkeyKeys display={hotkey} /> : null}
            </li>
          )
        })}
      </ul>
      <p className="mt-auto flex items-center justify-center gap-2 text-muted-foreground">
        <EscKey /> takes you back out.
      </p>
    </>
  )
}

function ToolStep({ kind, settings }: { kind: SessionKind; settings: AppSettings }) {
  const { name, summary } = TOOLS[kind]
  const hotkey = activeHotkey(settings, kind)
  const intensity = settings.screenshotBorderIntensity
  return (
    <>
      <div className="flex flex-col gap-1.5 pr-8">
        <DialogTitle className="text-lg">{name}</DialogTitle>
        <DialogDescription>{summary}</DialogDescription>
      </div>
      {kind === "screenshot" ? (
        <TourScene kind={kind} intensity={intensity} label="A region is dragged out and captured" />
      ) : kind === "screenVideo" ? (
        <TourScene kind={kind} intensity={intensity} label="A region is dragged out and recorded after a countdown" />
      ) : kind === "liveDraw" ? (
        <TourScene kind={kind} intensity={intensity} label="A line, a rectangle, and an arrow are drawn" />
      ) : (
        <LiveCursorPreview settings={settings} className="h-36" />
      )}
      <div className="flex items-center gap-3">
        {hotkey ? <HotkeyKeys display={hotkey} /> : null}
        <span className="min-w-0 flex-1 text-muted-foreground">
          {hotkey ? describeHotkey(hotkey) : "Start it from the sidebar or the tray menu"}
        </span>
        <TryButton kind={kind} />
      </div>
      <Controls kind={kind} settings={settings} />
    </>
  )
}

/** Starts the real tool on top of the tour, which is still there afterwards. */
function TryButton({ kind }: { kind: SessionKind }) {
  const liveCursorOn = useLiveCursor()
  const recording = useScreenVideo()
  const stops = (kind === "liveCursor" && liveCursorOn) || (kind === "screenVideo" && recording)

  async function run() {
    try {
      await startSession(kind, false)
    } catch (error: unknown) {
      toast.error(errorMessage(error, "Could not start the session"))
    }
  }

  return (
    <Button
      variant="outline"
      aria-label={`${stops ? "Stop" : "Try"} ${TOOLS[kind].name}`}
      onClick={() => void run()}
    >
      {stops ? <SquareIcon data-icon="inline-start" /> : <PlayIcon data-icon="inline-start" />}
      {stops ? "Stop" : "Try it"}
    </Button>
  )
}

function Controls({ kind, settings }: { kind: SessionKind; settings: AppSettings }) {
  switch (kind) {
    case "screenshot":
      return (
        <ControlList>
          <Control input={IS_WINDOWS ? "Click a window or drag" : "Click or drag"}>
            Save, copy, and close
          </Control>
          <Control input="Right-click or right-drag">Save and take another</Control>
          <Control input="Scroll">Zoom in on small details</Control>
          <Control input={<EscKey />}>Cancel without saving</Control>
        </ControlList>
      )
    case "screenVideo":
      return (
        <ControlList>
          <Control input="Click a window or drag">Choose what to record</Control>
          <Control input="3, 2, 1">Recording starts</Control>
          <Control input={<EscKey />}>Stop, save, and copy the video</Control>
          <Control input="Settings">Choose whether to record sound</Control>
          <Control input="Paste in a chat">Share it right away</Control>
        </ControlList>
      )
    case "liveDraw": {
      const { rectangle, arrow, straightLine } = settings.liveDrawShapeModifiers
      const shapes = [
        { name: "rectangle", modifier: rectangle },
        { name: "arrow", modifier: arrow },
        { name: "line", modifier: straightLine },
      ].flatMap(({ name, modifier }) =>
        modifier === "none" ? [] : [{ name, key: MODIFIER_KEYS[modifier] }],
      )
      return (
        <ControlList>
          <Control input="Drag">
            {settings.liveDrawFreeDrawEnabled ? "Draw freehand" : "Draw a rectangle"}
          </Control>
          {shapes.length > 0 ? (
            <Control
              input={
                <>
                  {shapes.map(({ name, key }) => (
                    <Key key={name}>{key}</Key>
                  ))}
                  + drag
                </>
              }
            >
              Draw {shapes.map(({ name }) => name).join(", ")}
            </Control>
          ) : null}
          <Control input="Scroll">Change the line thickness</Control>
          <Control input={<EscKey />}>Clear the drawing and close</Control>
        </ControlList>
      )
    }
    case "liveCursor":
      return (
        <ControlList>
          <Control input="Click or scroll">Shows an animation, try it above</Control>
          <Control input="Switch apps">Stays on while you work</Control>
          {settings.liveCursorEscapeEnabled ? (
            <Control input={<EscKey />}>Turn it off</Control>
          ) : (
            <Control input="Hotkey or sidebar">Turn it off</Control>
          )}
        </ControlList>
      )
  }
}

function DoneStep({
  settings,
  onChange,
}: {
  settings: AppSettings
  onChange: (settings: AppSettings) => Promise<AppSettings>
}) {
  async function setRunAtStartup(runAtStartup: boolean) {
    try {
      await onChange({ ...settings, runAtStartup })
    } catch (error: unknown) {
      toast.error(errorMessage(error, "Could not save the setting"))
    }
  }

  return (
    <>
      <div className="flex flex-col gap-1.5 pt-4 pr-8">
        <DialogTitle className="text-xl">You're all set</DialogTitle>
        <DialogDescription>A few things worth knowing.</DialogDescription>
      </div>
      <Field orientation="horizontal" className="rounded-lg p-3 ring-1 ring-border">
        <FieldContent>
          <FieldLabel htmlFor="tour-startup">Start with the operating system</FieldLabel>
          <FieldDescription>Starts hidden in the tray, so the tools are always ready.</FieldDescription>
        </FieldContent>
        <Switch
          id="tour-startup"
          checked={settings.runAtStartup}
          onCheckedChange={(checked) => void setRunAtStartup(checked)}
        />
      </Field>
      <dl className="flex flex-col gap-4">
        {IS_WINDOWS ? (
          <Tip title="Stuck in a tool?">
            Press <EscKey /> or the same hotkey again.
          </Tip>
        ) : (
          <Tip title="Stuck in a tool?">
            Press <EscKey />.
          </Tip>
        )}
        <Tip title="Your captures">
          {IS_WINDOWS ? "Screenshots and videos" : "Screenshots"} are listed under Captures. Click a screenshot to edit it.
        </Tip>
        {settings.minimizeToTrayOnClose ? (
          <Tip title="Closing the window">
            Screen Tools keeps running in the system tray. Quit it from the tray menu.
          </Tip>
        ) : null}
        {IS_WINDOWS ? (
          <Tip title="Different hotkeys">Change them in Settings, on the page of each tool.</Tip>
        ) : null}
        <Tip title="See this again">Go to Settings, General, and choose Start tour.</Tip>
      </dl>
    </>
  )
}

function Tip({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="font-medium">{title}</dt>
      <dd className="text-muted-foreground">{children}</dd>
    </div>
  )
}

function ControlList({ children }: { children: React.ReactNode }) {
  return <dl className="flex flex-col divide-y rounded-lg px-3 ring-1 ring-border">{children}</dl>
}

function Control({ input, children }: { input: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-h-9 items-center gap-3">
      <dt className="flex w-1/2 items-center gap-1 font-medium">{input}</dt>
      <dd className="w-1/2 text-muted-foreground">{children}</dd>
    </div>
  )
}

/** Stands out, because leaving a tool is what people look for first. */
function EscKey() {
  return <Key className="border-orange-600 bg-orange-400 text-orange-950">Esc</Key>
}
