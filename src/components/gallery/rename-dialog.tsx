import { useState } from "react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { errorMessage, renameCapture } from "@/lib/api"
import { isVideo } from "@/lib/gallery"
import type { GalleryItem } from "@/lib/types"

type RenameDialogProps = {
  item: GalleryItem | null
  onClose: () => void
  onRenamed: (from: string, to: string) => void
}

export function RenameDialog({ item, onClose, onRenamed }: RenameDialogProps) {
  return (
    <Dialog open={item !== null} onOpenChange={(open) => !open && onClose()}>
      {item ? <RenameForm key={item.path} item={item} onClose={onClose} onRenamed={onRenamed} /> : null}
    </Dialog>
  )
}

function RenameForm({ item, onClose, onRenamed }: RenameDialogProps & { item: GalleryItem }) {
  const [name, setName] = useState(item.fileName.replace(/\.(png|mp4)$/i, ""))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    try {
      onRenamed(item.path, await renameCapture(item.path, name))
      onClose()
    } catch (reason) {
      setError(errorMessage(reason, "Could not rename the capture"))
      setSaving(false)
    }
  }

  return (
    <DialogContent>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (!saving) void save()
        }}
      >
        <DialogHeader>
          <DialogTitle>Rename capture</DialogTitle>
          <DialogDescription>The .{isVideo(item) ? "mp4" : "png"} extension is kept.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Input
            autoFocus
            value={name}
            aria-label="Name"
            aria-invalid={error !== null}
            onFocus={(event) => event.target.select()}
            onChange={(event) => {
              setName(event.target.value)
              setError(null)
            }}
          />
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || name.trim() === ""}>
            Rename
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
