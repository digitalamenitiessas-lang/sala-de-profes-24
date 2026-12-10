import { cn } from '@/lib/utils'
import { iniciales } from './util'

export function Avatar({ nombre, url, className }: { nombre: string; url: string | null; className?: string }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={`Foto de ${nombre}`} className={cn('rounded-2xl object-cover', className)} />
  ) : (
    <div className={cn('flex items-center justify-center rounded-2xl bg-[#005938] font-bold text-white', className)} aria-hidden>
      {iniciales(nombre)}
    </div>
  )
}
