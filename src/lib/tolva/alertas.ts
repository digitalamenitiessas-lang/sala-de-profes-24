import { fueraDeRango, hoyAR, type ControlCafe } from './cruce'
import { mermaAlta } from './merma'
import { lecheFuera, type ControlLeche } from '@/lib/leche/cruce'

// ---------------------------------------------------------------------------
// Alertas del café y la leche de ayer (Tolva → Control). En Santa Fe están en
// las alertas del control interno (lib/operaciones/alertas, 4777b05, 7b0195a y 275c65e),
// que la 24 no tiene: acá salen arriba de la pestaña, como en Horneado.
// ---------------------------------------------------------------------------

export type AlertaCafe = { nivel: 'rojo' | 'ambar'; texto: string }

const sumarDias = (fecha: string, d: number) => new Date(Date.parse(`${fecha}T12:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10)
const juntar = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`)

export function alertasCafe(cafe: ControlCafe | null | undefined, leche: ControlLeche | null | undefined = null): AlertaCafe[] {
  const A: AlertaCafe[] = []
  const rojo = (texto: string) => A.push({ nivel: 'rojo', texto })
  const ambar = (texto: string) => A.push({ nivel: 'ambar', texto })
  const hoy = cafe?.merma?.hoy ?? hoyAR()
  const ayer = sumarDias(hoy, -1)

  // Leche: ayer sin contar y el último tramo entre conteos fuera de rango
  if (leche) {
    const sinContar = leche.leches.filter((l) => l.diasSinContar.includes(ayer))
    if (sinContar.length) ambar(`Ayer no se contó la leche (${juntar(sinContar.map((l) => l.nombre.toLowerCase()))})`)
    for (const l of leche.leches) {
      const i = l.intervalos[l.intervalos.length - 1]
      if (!i || !lecheFuera(i) || i.hasta.slice(0, 10) < sumarDias(hoy, -2)) continue
      const d = Math.abs(i.diferencia).toLocaleString('es-AR', { maximumFractionDigits: 1 })
      if (i.diferencia > 0) rojo(`${l.nombre}: en el último conteo se usaron ${d} l más de lo que piden los ${i.vendidos} platos vendidos`)
      else ambar(`${l.nombre}: las ventas piden ${d} l más de lo que se usó (¿compra sin cargar o receta de más?)`)
    }
  }
  if (!cafe) return A.sort((a, b) => (a.nivel === b.nivel ? 0 : a.nivel === 'rojo' ? -1 : 1))

  // Tolva contra cafés vendidos (los dos turnos)
  const turnos = cafe.turnos.filter((t) => t.fecha === ayer)
  const nombre = (t: { turno: string }) => (t.turno === 'TM' ? 'la mañana' : 'la tarde')
  const sinAgregado = turnos.filter((t) => t.estado === 'falta_agregado')
  if (sinAgregado.length) ambar(`Ayer la tolva de ${juntar(sinAgregado.map(nombre))} terminó con más café del que empezó: cargaron café y no lo anotaron`)
  const sinControl = turnos.filter((t) => t.estado === 'sin_registro' || t.estado === 'sin_cerrar')
  if (sinControl.length) ambar(`Ayer no se cerró el control de tolva de ${juntar(sinControl.map(nombre))}`)
  for (const t of turnos) {
    if (!fueraDeRango(t) || t.diferencia == null) continue
    const g = Math.abs(t.diferencia).toLocaleString('es-AR')
    if (t.diferencia > 0) rojo(`Ayer a ${nombre(t)} la tolva usó ${g} g de café más de lo que piden los ${t.cafes} cafés vendidos`)
    else ambar(`Ayer a ${nombre(t)} se vendieron cafés por ${g} g más de lo que usó la tolva: revisar el peso o las recetas`)
  }

  // Merma del día, de pesaje a pesaje (con el descarte aparte)
  const m = cafe.merma?.dias.find((d) => d.fecha === ayer)
  if (m && m.tramos > 0 && mermaAlta(m)) {
    const pct = Math.round((m.mermaPct ?? 0) * 100)
    rojo(`Ayer la merma de café fue ${pct} %: se usaron ${m.merma.toLocaleString('es-AR')} g más de lo que piden los ${m.cafes} cafés vendidos${m.descarte > 0 ? ` (${m.descarte.toLocaleString('es-AR')} g de descarte, ${m.sinExplicar.toLocaleString('es-AR')} g sin explicar)` : ''}`)
  }
  if (m && m.alertas > 0) ambar(`Ayer ${m.alertas === 1 ? 'hubo una caída de la tolva que no cierra y se confirmó igual' : `hubo ${m.alertas} caídas de la tolva que no cierran y se confirmaron igual`}: revisar el control de tolva`)

  return A.sort((a, b) => (a.nivel === b.nivel ? 0 : a.nivel === 'rojo' ? -1 : 1))
}
