import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Send } from 'lucide-react'
import { useEffect, useState } from 'react'

import type { TelegramLinkStatus } from '@/data/repository'
import { useRepository } from '@/data/use-repository'

const STATUS_KEY = ['telegram-status']

/** Vincula el Telegram de la persona para recibir en privado sus recordatorios. */
export function TelegramLinkButton() {
  const repository = useRepository()
  const queryClient = useQueryClient()
  const [linkUrl, setLinkUrl] = useState('')
  const [notYet, setNotYet] = useState(false)
  const status = useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => repository.getTelegramStatus(),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  const saveStatus = (next: TelegramLinkStatus) => queryClient.setQueryData(STATUS_KEY, next)

  const start = useMutation({
    mutationFn: () => repository.startTelegramLink(),
    onSuccess: (result) => {
      setNotYet(false)
      setLinkUrl(result.url)
    },
  })
  const check = useMutation({
    mutationFn: () => repository.checkTelegramLink(),
    onSuccess: (next) => {
      saveStatus(next)
      if (next.linked) setLinkUrl('')
      setNotYet(!next.linked)
    },
  })
  const unlink = useMutation({
    mutationFn: () => repository.unlinkTelegram(),
    onSuccess: saveStatus,
  })

  const checkLink = check.mutate
  const checking = check.isPending
  // Al volver de Telegram a la app se verifica solo.
  useEffect(() => {
    if (!linkUrl) return
    const verify = () => {
      if (document.visibilityState === 'visible' && !checking) checkLink()
    }
    document.addEventListener('visibilitychange', verify)
    return () => document.removeEventListener('visibilitychange', verify)
  }, [linkUrl, checking, checkLink])

  if (!status.data?.configured) return null
  const error = start.error ?? check.error ?? unlink.error

  if (status.data.linked) {
    return (
      <div className="mt-2 flex min-h-10 items-center justify-between gap-2 rounded-xl border border-black/10 bg-white px-3 text-[11px] font-bold text-ink-950">
        <span className="flex items-center gap-1.5"><CheckCircle2 className="size-4 text-sky-600" /> Avisos de Telegram activos</span>
        <button
          className="rounded-lg px-2 py-1 text-[10px] font-black text-ink-800/55 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
          disabled={unlink.isPending}
          onClick={() => unlink.mutate()}
          type="button"
        >
          {unlink.isPending ? 'QUITANDO…' : 'DESVINCULAR'}
        </button>
      </div>
    )
  }

  return (
    <div className="mt-2">
      {!linkUrl
        ? (
            <button
              className="flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-3 text-[11px] font-black text-white hover:bg-sky-700 disabled:opacity-50"
              disabled={start.isPending}
              onClick={() => start.mutate()}
              type="button"
            >
              <Send className="size-4" /> {start.isPending ? 'PREPARANDO…' : 'RECIBIR AVISOS EN TELEGRAM'}
            </button>
          )
        : (
            <div className="rounded-xl border border-black/10 bg-white p-3 text-[11px] text-ink-950">
              <p className="font-semibold leading-relaxed">
                1. Abre el bot y presiona <strong>INICIAR</strong>. 2. Regresa aquí y confirma.
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <a
                  className="flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-2 font-black text-white hover:bg-sky-700"
                  href={linkUrl}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  <Send className="size-3.5" /> ABRIR TELEGRAM
                </a>
                <button
                  className="min-h-10 rounded-lg border border-sky-600 px-2 font-black text-sky-600 hover:bg-sky-600 hover:text-white disabled:opacity-50"
                  disabled={check.isPending}
                  onClick={() => check.mutate()}
                  type="button"
                >
                  {check.isPending ? 'VERIFICANDO…' : 'YA LO INICIÉ'}
                </button>
              </div>
              {notYet && !check.isPending && (
                <p className="mt-2 rounded-lg bg-amber-50 p-2 font-semibold text-amber-900">
                  Aún no recibimos tu inicio. Presiona INICIAR en el bot y vuelve a confirmar en unos segundos.
                </p>
              )}
            </div>
          )}
      {error && <p className="mt-2 text-center text-[10px] font-bold text-red-700">{error.message}</p>}
    </div>
  )
}
