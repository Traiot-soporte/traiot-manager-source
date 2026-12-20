import { ListChecks, Mail, MapPin, Phone } from 'lucide-react'

import { WhatsAppIcon } from '@/components/whatsapp-icon'
import type { CommunicationChannel } from '@/data/repository'

export function CommunicationChannelIcon({ channel, className }: { readonly channel: CommunicationChannel; readonly className?: string }) {
  if (channel === 'WHATSAPP') return <WhatsAppIcon className={className} />
  if (channel === 'LLAMADA') return <Phone className={className} />
  if (channel === 'VISITA') return <MapPin className={className} />
  if (channel === 'SEGUIMIENTO') return <ListChecks className={className} />
  return <Mail className={className} />
}
