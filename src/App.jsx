import { useState, useEffect, useMemo, useCallback, useId } from 'react'
import {
  ShoppingBag,
  UserCheck,
  Flame,
  LayoutDashboard,
  Radio,
  RefreshCw,
  Plus,
  Trash2,
  CheckCircle,
  Clock,
  Bell,
  AlertTriangle,
  DollarSign,
  Truck,
  QrCode,
  Utensils,
  Store as StoreIcon,
  RotateCcw,
  ChefHat,
  Check,
  X,
  Lock,
  Unlock,
  LogOut,
  ShieldCheck,
  KeyRound,
  Copy,
  ExternalLink,
  Printer,
  Sparkles,
  Settings,
  MapPin,
  Save,
  MessageCircle,
  Bike,
  Power
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { supabase, supabaseUrl } from './lib/supabase'

// Função utilitária para padronizar table_number em 2 dígitos limpos sem cerquilha (ex: '01', '02')
const formatTableNumber = (num) => {
  if (num === null || num === undefined) return '01'
  const clean = String(num).replace(/[^0-9]/g, '').trim()
  if (!clean) {
    return String(num).replace('#', '').trim()
  }
  const parsed = parseInt(clean, 10)
  return parsed.toString().padStart(2, '0')
}

// =============================================================================
// GERADOR OFICIAL DE PIX COPIA E COLA (PADRÃO BR CODE / BANCO CENTRAL EMV)
// =============================================================================
// Algoritmo CRC16-CCITT (polinômio 0x1021, valor inicial 0xFFFF)
function crc16Ccitt(str) {
  let crc = 0xffff
  for (let c = 0; c < str.length; c++) {
    crc ^= str.charCodeAt(c) << 8
    for (let i = 0; i < 8; i++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff
      } else {
        crc = (crc << 1) & 0xffff
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}

// Formata Tag-Length-Value (TLV)
function formatTLV(id, value) {
  const str = String(value ?? '')
  const len = String(str.length).padStart(2, '0')
  return `${id}${len}${str}`
}

// Remove acentos e caracteres especiais para nomes/cidades no padrão EMV
function removeAccents(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Formata número de WhatsApp brasileiro garantindo prefixo DDI 55 (ex: 5573999887766)
function formatWhatsAppPhoneBr(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D/g, '')
  if (!digits) return ''
  const withoutLeadingZero = digits.startsWith('0') ? digits.slice(1) : digits
  if (withoutLeadingZero.startsWith('55') && withoutLeadingZero.length >= 12) {
    return withoutLeadingZero
  }
  return `55${withoutLeadingZero}`
}

// Gera o texto formatado da ficha pronta de entrega para o motoqueiro
function buildMotoboySlipText(del, storeObj) {
  if (!del) return ''
  const paymentLabel =
    del.payment_method === 'PIX_APP'
      ? 'PIX Online (Conferir Pagamento)'
      : del.payment_method === 'CARTAO_ENTREGA'
        ? 'Cartão na Entrega (Levar Maquininha)'
        : del.payment_method === 'DINHEIRO'
          ? `Dinheiro na Entrega${del.change_for ? ` (Troco p/ R$ ${del.change_for})` : ''}`
          : del.payment_method || 'A Combinar'

  const lines = [
    `🛵 *FICHA DE ENTREGA - ${(storeObj?.name || 'PEDE AQUI').toUpperCase()}*`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `👤 *Cliente:* ${del.customer_name || 'Cliente'}`,
    `📞 *Telefone:* ${del.phone || 'Não informado'}`,
    `📍 *Bairro:* ${del.neighborhood || 'Centro'}`,
    `🏠 *Endereço:* ${del.address || 'Balcão / Retirada'}`,
    del.reference_point ? `🧭 *Referência:* ${del.reference_point}` : null,
    `━━━━━━━━━━━━━━━━━━━━`,
    `🍔 *Itens:* ${del.items_summary || ''}`,
    `🚚 *Taxa Entrega:* R$ ${Number(del.delivery_fee || 0).toFixed(2)}`,
    `💰 *TOTAL:* *R$ ${Number(del.total || 0).toFixed(2)}*`,
    `💳 *Pagamento:* ${paymentLabel}`,
    `📌 *Situação:* ${del.paid ? '✅ PAGO VIA PIX' : '⚠️ COBRAR NA ENTREGA'}`,
  ].filter(Boolean)

  return lines.join('\n')
}

// Monta link oficial https://wa.me/55... com ficha pronta de entrega para o motoqueiro
function buildMotoboyWhatsAppUrl(del, storeObj, phoneOverride = null) {
  const rawPhone = phoneOverride !== null ? phoneOverride : storeObj?.motoboy_whatsapp
  const phoneBr = formatWhatsAppPhoneBr(rawPhone)
  const slipText = buildMotoboySlipText(del, storeObj)
  const encodedText = encodeURIComponent(slipText)
  return phoneBr
    ? `https://wa.me/${phoneBr}?text=${encodedText}`
    : `https://wa.me/?text=${encodedText}`
}

// Gerador Real de Pix Copia e Cola (BR Code EMV / BCB Standard)
function generatePixPayload({ pixKey, merchantName, merchantCity, amount, txid }) {
  const cleanKey = String(pixKey || '73999999999').trim()
  const cleanName = removeAccents(merchantName || 'Point da Praca').slice(0, 25) || 'Point da Praca'
  const cleanCity = removeAccents(merchantCity || 'Itororo').slice(0, 15) || 'Itororo'
  const cleanTxid = String(txid || '***').replace(/[^a-zA-Z0-9]/g, '').slice(0, 25) || '***'

  // Subtags da Conta do Comerciante (Tag 26)
  const accountInfo = formatTLV('00', 'br.gov.bcb.pix') + formatTLV('01', cleanKey)

  // Montagem do payload EMV sem o CRC
  let payload = ''
  payload += formatTLV('00', '01') // Payload Format Indicator
  payload += formatTLV('26', accountInfo) // Merchant Account Information (PIX)
  payload += formatTLV('52', '0000') // Merchant Category Code (0000 = Geral)
  payload += formatTLV('53', '986') // Transaction Currency (986 = Real Brasileiro BRL)

  const numAmount = Number(amount)
  if (!isNaN(numAmount) && numAmount > 0) {
    payload += formatTLV('54', numAmount.toFixed(2)) // Transaction Amount
  }

  payload += formatTLV('58', 'BR') // Country Code (BR)
  payload += formatTLV('59', cleanName) // Merchant Name
  payload += formatTLV('60', cleanCity) // Merchant City
  payload += formatTLV('62', formatTLV('05', cleanTxid)) // Additional Data Field (txid / Identificador)
  payload += '6304' // CRC16 Tag + Length placeholder

  // Calcula o CRC16 sobre toda a string incluindo '6304'
  const crc = crc16Ccitt(payload)
  return `${payload}${crc}`
}

// =============================================================================
// IDENTIDADE VISUAL OFICIAL PEDEAQUI
// =============================================================================
const BRAND = {
  brasa: '#FF5A1F',
  ambar: '#F59E0B',
  grafite: '#1C1917',
  noite: '#0B0F19',
  creme: '#FAF9F6',
}

// Marca vetorial (pin/balão de pedido em gradiente Laranja Brasa com detalhes de QR Code)
function PedeAquiMark({ size = 40, className = '' }) {
  const gradId = `pa-grad-${useId().replace(/:/g, '')}`
  return (
    <svg
      width={size}
      height={(size * 56) / 48}
      viewBox="0 0 48 56"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="PedeAqui"
    >
      <defs>
        <linearGradient id={gradId} x1="6" y1="2" x2="44" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={BRAND.brasa} />
          <stop offset="1" stopColor={BRAND.ambar} />
        </linearGradient>
      </defs>
      {/* Pin / balão de pedido */}
      <path
        fill={`url(#${gradId})`}
        d="M24 2C12.4 2 3 11.2 3 22.6c0 14.8 17.6 29.6 19.6 31.2a2.2 2.2 0 0 0 2.8 0C27.4 52.2 45 37.4 45 22.6 45 11.2 35.6 2 24 2z"
      />
      {/* Placa interna com QR Code estilizado */}
      <rect x="12" y="10.5" width="24" height="24" rx="5" fill="#FFFFFF" />
      <rect x="15" y="13.5" width="7" height="7" rx="1.6" fill={BRAND.brasa} />
      <rect x="17.2" y="15.7" width="2.6" height="2.6" rx="0.6" fill="#FFFFFF" />
      <rect x="26" y="13.5" width="7" height="7" rx="1.6" fill={BRAND.brasa} />
      <rect x="28.2" y="15.7" width="2.6" height="2.6" rx="0.6" fill="#FFFFFF" />
      <rect x="15" y="24.5" width="7" height="7" rx="1.6" fill={BRAND.brasa} />
      <rect x="17.2" y="26.7" width="2.6" height="2.6" rx="0.6" fill="#FFFFFF" />
      <rect x="26" y="24.5" width="3" height="3" rx="0.6" fill={BRAND.noite} />
      <rect x="30" y="28.5" width="3" height="3" rx="0.6" fill={BRAND.noite} />
      <rect x="26" y="28.5" width="3" height="3" rx="0.6" fill={BRAND.ambar} />
      {/* Brilho */}
      <circle cx="38" cy="9" r="2.2" fill="#FFFFFF" fillOpacity="0.55" />
    </svg>
  )
}

// Logotipo Oficial PedeAqui: marca + tipografia "Pede" (branco/grafite) + "Aqui" (laranja) + selo da cidade
function PedeAquiLogo({ size = 36, theme = 'dark', city = '', showCity = true, tagline = '', className = '' }) {
  const pedeColor = theme === 'light' ? BRAND.grafite : '#FFFFFF'
  const subColor = theme === 'light' ? '#78716C' : '#94A3B8'
  return (
    <div className={`flex items-center gap-2.5 select-none ${className}`}>
      <PedeAquiMark size={size} className="shrink-0 drop-shadow-[0_4px_10px_rgba(255,90,31,0.35)]" />
      <div className="leading-none">
        <div
          className="font-extrabold tracking-tight"
          style={{ fontSize: Math.round(size * 0.62), lineHeight: 1 }}
        >
          <span style={{ color: pedeColor }}>Pede</span>
          <span
            style={{
              backgroundImage: `linear-gradient(90deg, ${BRAND.brasa}, ${BRAND.ambar})`,
              WebkitBackgroundClip: 'text',
              backgroundClip: 'text',
              color: 'transparent',
            }}
          >
            Aqui
          </span>
        </div>
        {(tagline || (showCity && city)) && (
          <div className="flex items-center gap-1.5 mt-1">
            {showCity && city && (
              <span
                className="px-1.5 py-[2px] rounded-full text-[9px] font-bold uppercase tracking-wider"
                style={{
                  color: BRAND.brasa,
                  backgroundColor: 'rgba(255,90,31,0.10)',
                  border: '1px solid rgba(255,90,31,0.28)',
                }}
              >
                📍 {city}
              </span>
            )}
            {tagline && (
              <span className="text-[10px] font-semibold" style={{ color: subColor }}>
                {tagline}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// Emoji apetitoso por categoria/nome do prato (sem depender de imagens externas)
function getProductEmoji(prod) {
  const name = String(prod?.name || '').toLowerCase()
  const cat = String(prod?.category || '').toLowerCase()
  if (name.includes('chopp') || name.includes('cerveja')) return '🍺'
  if (name.includes('suco')) return '🍊'
  if (name.includes('coca') || name.includes('refri') || name.includes('guaran')) return '🥤'
  if (name.includes('batata') || name.includes('fritas')) return '🍟'
  if (name.includes('pizza')) return '🍕'
  if (name.includes('açaí') || name.includes('acai') || cat.includes('sobremesa')) return '🍨'
  if (cat.includes('bebida')) return '🥤'
  if (cat.includes('porç') || cat.includes('porc') || cat.includes('petisco')) return '🍗'
  if (cat.includes('hamb') || name.includes('burg')) return '🍔'
  return '🍽️'
}

// UUID real da loja no Supabase (Point da Praça)
const STORE_UUID = '3ad108fe-8e70-49f1-b06a-a25dc21f2031'

// Leitura inicial de parâmetros de URL para evitar renders em cascata
const getInitialUrlParams = () => {
  try {
    if (typeof window === 'undefined') return { mesa: null, modo: null, isEquipe: false }
    const searchParams = new URLSearchParams(window.location.search)
    const mesa = searchParams.get('mesa')
    const modo = searchParams.get('modo')
    const equipe = searchParams.get('equipe')
    const path = (window.location.pathname || '').toLowerCase()
    const hash = (window.location.hash || '').toLowerCase()
    const isEquipe =
      equipe === '1' ||
      equipe === 'true' ||
      path.includes('/equipe') ||
      hash === '#equipe'
    return { mesa, modo, isEquipe }
  } catch {
    return { mesa: null, modo: null, isEquipe: false }
  }
}

const INITIAL_URL = getInitialUrlParams()

// Zonas / Bairros de entrega padrão de fallback (sincronizados com stores.delivery_zones)
const DEFAULT_DELIVERY_ZONES = [
  { id: 'centro', name: 'Centro / Praça Coronel João Borges', fee: 5.0, eta: '20-30 min' },
  { id: 'urbis', name: 'Bairro Urbis / Caixa D Água', fee: 5.0, eta: '25-35 min' },
  { id: 'loteamento', name: 'Loteamento / Vila Operária', fee: 5.0, eta: '25-35 min' },
  { id: 'bandeira', name: 'Distrito de Bandeira do Colônia', fee: 12.0, eta: '40-55 min' },
  { id: 'riodomeio', name: 'Distrito de Rio do Meio', fee: 15.0, eta: '45-60 min' },
]

// Dados iniciais de fallback para garantir funcionamento imediato
const INITIAL_STORE = {
  id: STORE_UUID,
  slug: 'point-da-praca',
  name: 'Point da Praça Burger & Bar',
  city: 'Itororó-BA',
  category: 'Hamburgueria & Petiscos',
  address: 'Praça Coronel João Borges - Centro',
  delivery_time: '25-35 min',
  base_delivery_fee: 5.0,
  pix_key: '73999999999',
  motoboy_whatsapp: '',
  delivery_zones: DEFAULT_DELIVERY_ZONES,
  is_open: true,
}

const INITIAL_PRODUCTS = [
  {
    id: 'prod-1',
    name: 'X-Burguer Artesanal',
    description: 'Pão brioche, hambúrguer bovino 160g, queijo cheddar derretido, bacon crocante e maionese defumada da casa.',
    price: 28.9,
    category: 'Hambúrgueres',
    station: 'COZINHA',
    has_meat_point: true,
    available: true,
    ingredients: ['Pão Brioche', 'Hambúrguer 160g', 'Queijo Cheddar', 'Bacon Crocante', 'Maionese Especial'],
  },
  {
    id: 'prod-2',
    name: 'Duplo Bacon & Cheddar Monster',
    description: 'Pão australiano tostado, 2 hambúrgueres de 140g, cheddar em dobro, cebola caramelizada e fatias generosas de bacon.',
    price: 36.5,
    category: 'Hambúrgueres',
    station: 'COZINHA',
    has_meat_point: true,
    available: true,
    ingredients: ['Pão Australiano', '2x Hambúrguer 140g', 'Duplo Cheddar', 'Cebola Caramelizada', 'Bacon'],
  },
  {
    id: 'prod-3',
    name: 'Smash Burger Clássico',
    description: 'Dois smash burgers de 80g com crostinha perfeita, queijo prato, picles artesanal e molho especial.',
    price: 22.0,
    category: 'Hambúrgueres',
    station: 'COZINHA',
    has_meat_point: false,
    available: true,
    ingredients: ['Pão Tradicional', 'Smash 80g', 'Queijo Prato', 'Picles'],
  },
  {
    id: 'prod-4',
    name: 'Batata Rústica com Alecrim & Páprica',
    description: 'Porção crocante temperada com alecrim fresco, flor de sal e páprica defumada. Acompanha molho de alho.',
    price: 22.0,
    category: 'Porções',
    station: 'COZINHA',
    has_meat_point: false,
    available: true,
    ingredients: ['Batata Rústica', 'Alecrim', 'Páprica', 'Molho de Alho'],
  },
  {
    id: 'prod-5',
    name: 'Chopp Artesanal Pilsen 500ml',
    description: 'Gelado e encorpado com colarinho cremoso, tirado na hora.',
    price: 14.0,
    category: 'Bebidas',
    station: 'BAR',
    has_meat_point: false,
    available: true,
    ingredients: ['Chopp'],
  },
  {
    id: 'prod-6',
    name: 'Suco Natural de Laranja 400ml',
    description: 'Feito com a fruta fresca na hora.',
    price: 9.0,
    category: 'Bebidas',
    station: 'BAR',
    has_meat_point: false,
    available: true,
    ingredients: ['Laranja Natural'],
  },
  {
    id: 'prod-7',
    name: 'Coca-Cola Zero / Normal 350ml',
    description: 'Lata 350ml bem gelada.',
    price: 6.0,
    category: 'Bebidas',
    station: 'BAR',
    has_meat_point: false,
    available: true,
    ingredients: [],
  },
]

const INITIAL_TABLES = [
  { id: 'tab-1', table_number: '01', status: 'LIVRE', opened_by: '', verified: false, guests: [], waiter_call: false, call_reason: '' },
  { id: 'tab-2', table_number: '02', status: 'OCUPADA', opened_by: 'Lucas Silva', verified: true, guests: ['Lucas', 'Mariana'], waiter_call: true, call_reason: 'Pedir mais gelo e conta' },
  { id: 'tab-3', table_number: '03', status: 'AGUARDANDO_CONFIRMACAO', opened_by: 'Rafael Rocha', verified: false, guests: ['Rafael'], waiter_call: false, call_reason: '' },
  { id: 'tab-4', table_number: '04', status: 'LIVRE', opened_by: '', verified: false, guests: [], waiter_call: false, call_reason: '' },
  { id: 'tab-5', table_number: '05', status: 'OCUPADA', opened_by: 'Camila Santos', verified: true, guests: ['Camila'], waiter_call: false, call_reason: '' },
]

const INITIAL_TABLE_ITEMS = [
  {
    id: 'item-1',
    table_number: '02',
    product_name: 'X-Burguer Artesanal',
    qty: 1,
    unit_price: 28.9,
    guest_name: 'Lucas',
    station: 'COZINHA',
    meat_point: 'Ao Ponto',
    notes: 'Sem cebola',
    status: 'PREPARANDO',
    paid: false,
    created_by: 'CLIENTE',
    created_at: new Date(Date.now() - 15 * 60000).toISOString(),
  },
  {
    id: 'item-2',
    table_number: '02',
    product_name: 'Chopp Artesanal Pilsen 500ml',
    qty: 2,
    unit_price: 14.0,
    guest_name: 'Mariana',
    station: 'BAR',
    meat_point: '',
    notes: 'Copos bem gelados',
    status: 'PRONTO',
    paid: false,
    created_by: 'CLIENTE',
    created_at: new Date(Date.now() - 12 * 60000).toISOString(),
  },
  {
    id: 'item-3',
    table_number: '05',
    product_name: 'Duplo Bacon & Cheddar Monster',
    qty: 1,
    unit_price: 36.5,
    guest_name: 'Camila',
    station: 'COZINHA',
    meat_point: 'Bem Passado',
    notes: '',
    status: 'PENDENTE',
    paid: false,
    created_by: 'GARCOM',
    created_at: new Date(Date.now() - 5 * 60000).toISOString(),
  },
]

const INITIAL_DELIVERIES = [
  {
    id: 'del-1',
    customer_name: 'João Pedro',
    phone: '(73) 98877-1234',
    mode: 'ENTREGA',
    neighborhood: 'Centro',
    address: 'Rua Castro Alves, 120',
    reference_point: 'Próximo à Igreja Matriz',
    items_summary: '1x X-Burguer Artesanal (Ao ponto), 1x Coca-Cola',
    subtotal: 34.9,
    delivery_fee: 5.0,
    total: 39.9,
    payment_method: 'PIX_APP',
    paid: true,
    status: 'EM_PREPARO',
    motoboy_name: '',
    created_at: new Date(Date.now() - 10 * 60000).toISOString(),
  },
]

export default function App() {
  // 4 Visões Principais do App
  const [activeView, setActiveView] = useState('cliente') // 'cliente' | 'garcom' | 'kds' | 'gestao'

  // Sub-modo na Visão Cliente: Delivery vs Mesa QR (iniciado automaticamente se ?mesa estiver na URL)
  const [clientSubMode, setClientSubMode] = useState(() => (INITIAL_URL.mesa ? 'mesa' : 'delivery'))

  // Estados com sincronização das 7 tabelas
  const [store, setStore] = useState(INITIAL_STORE)
  const [products, setProducts] = useState(INITIAL_PRODUCTS)
  const [missingIngredients, setMissingIngredients] = useState(['Bacon Crocante'])
  const [tables, setTables] = useState(INITIAL_TABLES)
  const [tableOrderItems, setTableOrderItems] = useState(INITIAL_TABLE_ITEMS)
  const [deliveries, setDeliveries] = useState(INITIAL_DELIVERIES)
  const [historyLogs, setHistoryLogs] = useState([])

  const [realtimeStatus, setRealtimeStatus] = useState('CONNECTING')
  const [loading, setLoading] = useState(false)
  const [toast, setToast] = useState(null)

  // Estados locais para formulários de interação
  const [cart, setCart] = useState([])
  const [selectedProductForModal, setSelectedProductForModal] = useState(null)
  const [selectedMeatPoint, setSelectedMeatPoint] = useState('Ao Ponto')
  const [orderNotes, setOrderNotes] = useState('')
  const [orderQty, setOrderQty] = useState(1)

  // Cliente Delivery Form
  const [deliveryForm, setDeliveryForm] = useState({
    name: '',
    phone: '',
    mode: 'ENTREGA',
    zone_id: 'centro',
    neighborhood: 'Centro / Praça Coronel João Borges',
    address: '',
    reference_point: '',
    payment_method: 'PIX_APP',
    change_for: '',
  })

  // Cliente Mesa QR Form (Iniciado travado na mesa se ?mesa=01 estiver na URL)
  const [clientSelectedTable, setClientSelectedTable] = useState(() =>
    INITIAL_URL.mesa ? formatTableNumber(INITIAL_URL.mesa) : '01'
  )
  const [clientGuestName, setClientGuestName] = useState('Você')

  // Garçom Form (Padronizado sempre com 2 dígitos: '01')
  const [waiterOrderForm, setWaiterOrderForm] = useState({
    table_number: '01',
    product_id: '',
    qty: 1,
    guest_name: 'Cliente',
    meat_point: 'Ao Ponto',
    notes: '',
  })

  // KDS Station Filter
  const [kdsStation, setKdsStation] = useState('TODOS')

  // Gestão / Adicionar Ingrediente em Falta
  const [newMissingInput, setNewMissingInput] = useState('')

  // Modal de Pagamento Pix Real (Padrão BR Code EMV Banco Central)
  const [pixModal, setPixModal] = useState({
    isOpen: false,
    title: '',
    amount: 0,
    tableNumber: null,
    txid: '',
    isDelivery: false,
    guestName: '',
  })
  const [copiedPix, setCopiedPix] = useState(false)

  // Sub-aba de Caixa & Gestão ('gestao' | 'caixa' | 'todos') e rascunhos de Auto-Gestão da Loja
  const [gestaoSubTab, setGestaoSubTab] = useState('gestao')
  const [settingsDraft, setSettingsDraft] = useState({
    pix_key: null,
    motoboy_whatsapp: null,
  })
  const [isSavingStoreSettings, setIsSavingStoreSettings] = useState(false)
  const [zonesDraft, setZonesDraft] = useState(null)
  const [isSavingZones, setIsSavingZones] = useState(false)

  // Estados Mobile-First: Bottom-Sheet da Sacola/Comanda, Fechamento de Mesa e WhatsApp Motoqueiro
  const [showMobileBagSheet, setShowMobileBagSheet] = useState(false)
  const [closeTableModal, setCloseTableModal] = useState({
    isOpen: false,
    tableNumber: null,
    paymentMethod: 'PIX',
  })
  const [motoboyModal, setMotoboyModal] = useState({
    isOpen: false,
    delivery: null,
    phoneOverride: null,
  })

  // Toast temporário de notificação (suporte a sucesso e erro visual)
  const notify = (msg, isError = false) => {
    setToast({ msg, isError })
    setTimeout(() => setToast(null), 4500)
  }

  // ==========================================================================
  // CONTROLE DE ACESSO DA EQUIPE & PARÂMETROS DA URL
  // ==========================================================================
  // Trava a mesa se a URL contiver parâmetro ?mesa=...
  const [isTableLocked] = useState(() => !!INITIAL_URL.mesa)

  // Sessão de equipe persistida no localStorage
  const [staffSession, setStaffSession] = useState(() => {
    try {
      const saved = localStorage.getItem('pedeaqui_staff_session')
      if (saved) {
        const parsed = JSON.parse(saved)
        if (parsed && parsed.role) return parsed
      }
    } catch {
      // ignore
    }
    return null
  })

  // Modal de Login da Equipe (iniciado aberto se /equipe ou ?equipe=1 na URL)
  const [showStaffModal, setShowStaffModal] = useState(() => INITIAL_URL.isEquipe)
  const [staffRoleSelect, setStaffRoleSelect] = useState('GARCOM')
  const [staffPinInput, setStaffPinInput] = useState('')
  const [staffPinError, setStaffPinError] = useState('')

  // Visão efetiva: se não houver autenticação da equipe, visitantes só acessam 'cliente'
  const effectiveView = staffSession ? activeView : 'cliente'

  // Login da equipe com validação de PIN por cargo
  const handleStaffLogin = (e) => {
    if (e && e.preventDefault) e.preventDefault()
    setStaffPinError('')

    const pin = staffPinInput.trim()
    let isValid = false

    if (staffRoleSelect === 'GARCOM' || staffRoleSelect === 'COZINHA') {
      if (pin === '1234' || pin === '9999') {
        isValid = true
      }
    } else if (staffRoleSelect === 'CAIXA') {
      if (pin === '9999') {
        isValid = true
      }
    }

    if (!isValid) {
      const msg =
        staffRoleSelect === 'CAIXA'
          ? 'PIN incorreto para Caixa/Gerente! (Dica padrão: 9999)'
          : 'PIN incorreto para Garçom/Cozinha! (Dica padrão: 1234)'
      setStaffPinError(msg)
      notify(msg, true)
      return
    }

    const sessionData = {
      role: staffRoleSelect,
      authenticated: true,
      timestamp: Date.now(),
    }

    try {
      localStorage.setItem('pedeaqui_staff_session', JSON.stringify(sessionData))
    } catch {
      // ignore
    }

    setStaffSession(sessionData)
    setShowStaffModal(false)
    setStaffPinInput('')
    setStaffPinError('')

    // Redireciona para a visão do cargo escolhido
    if (staffRoleSelect === 'GARCOM') {
      setActiveView('garcom')
      notify('🔓 Acesso liberado: App Garçom!')
    } else if (staffRoleSelect === 'COZINHA') {
      setActiveView('kds')
      notify('🔓 Acesso liberado: Cozinha KDS!')
    } else if (staffRoleSelect === 'CAIXA') {
      setActiveView('gestao')
      notify('🔓 Acesso liberado: Caixa & Gestão!')
    }
  }

  // Logout da equipe
  const handleStaffLogout = () => {
    try {
      localStorage.removeItem('pedeaqui_staff_session')
    } catch {
      // ignore
    }
    setStaffSession(null)
    setActiveView('cliente')
    notify('🔒 Sessão da equipe encerrada. Modo Cliente ativo.')
  }

  // ==========================================================================
  // CARREGAR DADOS DO SUPABASE (CENTRALIZADO)
  // ==========================================================================
  const fetchAllData = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true)
    try {
      const [
        storesRes,
        productsRes,
        missingRes,
        tablesRes,
        orderItemsRes,
        deliveriesRes,
        historyRes,
      ] = await Promise.allSettled([
        supabase.from('stores').select('*').limit(1),
        supabase.from('products').select('*'),
        supabase.from('missing_ingredients').select('*'),
        supabase.from('tables').select('*').order('table_number'),
        supabase.from('table_order_items').select('*').order('created_at', { ascending: false }),
        supabase.from('deliveries').select('*').order('created_at', { ascending: false }),
        supabase.from('history_logs').select('*').order('created_at', { ascending: false }),
      ])

      if (storesRes.status === 'fulfilled' && storesRes.value.data?.length > 0) {
        setStore(storesRes.value.data[0])
      }
      if (productsRes.status === 'fulfilled' && productsRes.value.data?.length > 0) {
        setProducts(productsRes.value.data)
      }
      if (missingRes.status === 'fulfilled' && missingRes.value.data) {
        setMissingIngredients(missingRes.value.data.map((m) => m.ingredient_name))
      }
      if (tablesRes.status === 'fulfilled' && tablesRes.value.data?.length > 0) {
        setTables(
          tablesRes.value.data.map((t) => ({
            ...t,
            table_number: formatTableNumber(t.table_number),
          }))
        )
      }
      if (orderItemsRes.status === 'fulfilled' && orderItemsRes.value.data) {
        setTableOrderItems(
          orderItemsRes.value.data.map((i) => ({
            ...i,
            table_number: formatTableNumber(i.table_number),
            station: (i.station || 'COZINHA').toUpperCase(),
          }))
        )
      }
      if (deliveriesRes.status === 'fulfilled' && deliveriesRes.value.data) {
        setDeliveries(deliveriesRes.value.data)
      }
      if (historyRes.status === 'fulfilled' && historyRes.value.data) {
        setHistoryLogs(
          historyRes.value.data.map((h) => ({
            ...h,
            table_number: h.table_number ? formatTableNumber(h.table_number) : '',
          }))
        )
      }
    } catch (err) {
      console.warn('Conexão Supabase usará fallback se tabelas estiverem restritas:', err)
    } finally {
      if (showLoading) setLoading(false)
    }
  }, [])

  // ==========================================================================
  // CONFIGURAÇÃO DO REALTIME (POSTGRES_CHANGES) & FALLBACK REDUNDANTE
  // ==========================================================================
  useEffect(() => {
    let isMounted = true

    // Carregamento inicial ao montar o componente
    const initLoad = async () => {
      await fetchAllData(false)
    }
    initLoad()

    // 1. Canal Realtime escutando postgres_changes com event: '*' e schema: 'public'
    const channel = supabase.channel('pedeaqui-realtime')

    channel.on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
      },
      (payload) => {
        console.log('[Supabase Realtime] Mudança detectada no schema public:', payload)
        if (isMounted) {
          fetchAllData(false)
        }
      }
    )

    channel.subscribe((status, err) => {
      if (isMounted) {
        setRealtimeStatus(status)
      }
      if (err) {
        console.error('Erro na subscrição Realtime:', err)
      }
    })

    // 2. Fallback de redundância: setInterval a cada 2500ms chamando fetchAllData() silenciosamente
    const interval = setInterval(() => {
      if (isMounted) {
        fetchAllData(false)
      }
    }, 2500)

    return () => {
      isMounted = false
      clearInterval(interval)
      supabase.removeChannel(channel)
    }
  }, [fetchAllData])

  // ==========================================================================
  // ZONAS DE ENTREGA POR BAIRRO (CONECTADAS A STORES.DELIVERY_ZONES)
  // ==========================================================================
  const storeDeliveryZones = useMemo(() => {
    if (Array.isArray(store.delivery_zones) && store.delivery_zones.length > 0) {
      return store.delivery_zones
    }
    return DEFAULT_DELIVERY_ZONES
  }, [store.delivery_zones])

  const selectedDeliveryZone = useMemo(() => {
    const byId = storeDeliveryZones.find((z) => z.id === deliveryForm.zone_id)
    if (byId) return byId
    const byName = storeDeliveryZones.find(
      (z) => (z.name || '').toLowerCase() === (deliveryForm.neighborhood || '').toLowerCase()
    )
    return byName || storeDeliveryZones[0] || DEFAULT_DELIVERY_ZONES[0]
  }, [storeDeliveryZones, deliveryForm.zone_id, deliveryForm.neighborhood])

  const currentDeliveryFee = (() => {
    if (deliveryForm.mode !== 'ENTREGA') return 0
    const parsed = Number(selectedDeliveryZone?.fee)
    if (!isNaN(parsed) && parsed >= 0) return parsed
    return Number(store.base_delivery_fee ?? 5.0)
  })()

  const displayedZonesForEditor = zonesDraft !== null ? zonesDraft : storeDeliveryZones

  // ==========================================================================
  // AÇÕES E MUTAÇÕES CONECTADAS AO SUPABASE
  // ==========================================================================

  // Adicionar ao Carrinho (Delivery)
  const handleAddToCart = () => {
    if (!selectedProductForModal) return
    if (!store.is_open) {
      notify('🔴 A loja está fechada no momento! Novos pedidos de delivery estão bloqueados.', true)
      return
    }
    const cartItem = {
      id: `${Date.now()}-${Math.random()}`,
      product: selectedProductForModal,
      qty: orderQty,
      meat_point: selectedProductForModal.has_meat_point ? selectedMeatPoint : '',
      notes: orderNotes,
      subtotal: selectedProductForModal.price * orderQty,
    }
    setCart((prev) => [...prev, cartItem])
    setSelectedProductForModal(null)
    setOrderNotes('')
    setOrderQty(1)
    notify(`Adicionado ao carrinho: ${selectedProductForModal.name}`)
  }

  // Finalizar Pedido de Delivery
  const handleCheckoutDelivery = async (e) => {
    e.preventDefault()
    if (!store.is_open) {
      notify('🔴 A loja está fechada no momento! Não estamos recebendo novos pedidos de delivery.', true)
      return
    }
    if (cart.length === 0) {
      notify('Seu carrinho está vazio!', true)
      return
    }
    if (!deliveryForm.name) {
      notify('Preencha seu nome para o pedido!', true)
      return
    }
    if (deliveryForm.mode === 'ENTREGA' && !deliveryForm.address.trim()) {
      notify('Preencha seu endereço (rua e número) para a entrega!', true)
      return
    }

    const subtotal = cart.reduce((sum, item) => sum + item.subtotal, 0)
    const fee = currentDeliveryFee
    const total = subtotal + fee
    const chosenNeighborhood =
      deliveryForm.mode === 'ENTREGA'
        ? selectedDeliveryZone?.name || deliveryForm.neighborhood || 'Centro'
        : 'Retirada no Balcão'
    const summary = cart.map((i) => `${i.qty}x ${i.product.name}${i.meat_point ? ` (${i.meat_point})` : ''}`).join(', ')

    // UUID real da loja cadastrada no Supabase
    const storeId = store?.id && store.id.length === 36 ? store.id : STORE_UUID

    const dbPayload = {
      store_id: storeId,
      customer_name: deliveryForm.name,
      phone: deliveryForm.phone || '(73) 99999-0000',
      mode: deliveryForm.mode,
      neighborhood: chosenNeighborhood,
      address: deliveryForm.mode === 'ENTREGA' ? deliveryForm.address : 'Balcão / Retirada',
      reference_point: deliveryForm.reference_point || '',
      items_summary: summary,
      subtotal,
      delivery_fee: fee,
      total,
      payment_method: deliveryForm.payment_method,
      paid: deliveryForm.payment_method === 'PIX_APP',
      change_for: deliveryForm.payment_method === 'DINHEIRO' ? deliveryForm.change_for || '' : '',
      status: 'EM_PREPARO',
      motoboy_name: '',
    }

    // Otimista na interface com UUID local
    const localId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `del-${Date.now()}`
    const newDelivery = {
      ...dbPayload,
      id: localId,
      created_at: new Date().toISOString(),
    }

    setDeliveries((prev) => [newDelivery, ...prev])
    setCart([])
    setShowMobileBagSheet(false)
    notify('🎉 Pedido de Delivery enviado com sucesso para a Cozinha!')

    if (deliveryForm.payment_method === 'PIX_APP') {
      setPixModal({
        isOpen: true,
        title: 'Pagamento PIX do Pedido Delivery',
        amount: total,
        tableNumber: null,
        txid: 'DELIVERY',
        isDelivery: true,
        guestName: deliveryForm.name,
      })
    }

    // Persistir no Supabase
    try {
      const { data, error } = await supabase.from('deliveries').insert([dbPayload]).select()
      if (error) {
        console.error('Erro ao salvar delivery no Supabase:', error)
        notify(`Erro no Supabase ao salvar delivery: ${error.message}`, true)
      } else if (data && data[0]) {
        setDeliveries((prev) => prev.map((d) => (d.id === localId ? data[0] : d)))
      }
    } catch (err) {
      console.error('Erro de conexão ao salvar delivery no Supabase:', err)
      notify(`Erro de conexão ao salvar delivery: ${err.message}`, true)
    }
  }

  // Solicitar Abertura de Mesa (Cliente Mesa QR)
  const handleRequestOpenTable = async (targetTable = clientSelectedTable) => {
    const formattedTable = formatTableNumber(targetTable)
    const guest = clientGuestName || 'Cliente'

    // Atualização otimista local
    setTables((prev) =>
      prev.map((t) =>
        formatTableNumber(t.table_number) === formattedTable
          ? {
            ...t,
            status: 'AGUARDANDO_CONFIRMACAO',
            opened_by: guest,
          }
          : t
      )
    )

    notify(`Mesa ${formattedTable}: Abertura solicitada! Aguardando aprovação do garçom.`)

    // Atualizar no Supabase para AGUARDANDO_CONFIRMACAO
    try {
      const { error } = await supabase
        .from('tables')
        .update({
          status: 'AGUARDANDO_CONFIRMACAO',
          opened_by: guest,
          updated_at: new Date().toISOString(),
        })
        .eq('table_number', formattedTable)

      if (error) {
        console.error('Erro ao solicitar abertura de mesa no Supabase:', error)
        notify(`Erro no Supabase ao solicitar abertura: ${error.message}`, true)
      }
    } catch (err) {
      console.error('Erro de conexão ao solicitar abertura de mesa:', err)
      notify(`Erro de conexão ao solicitar abertura: ${err.message}`, true)
    }
  }

  // Fazer Pedido de Mesa QR (Cliente ou Garçom)
  // REGRA: Bloqueia qualquer envio se mesa não for 'OCUPADA' (se garçom lançar manual em mesa 'LIVRE', muda para 'OCUPADA')
  const handleAddTableOrder = async (
    product,
    meatPoint,
    notes,
    qty = 1,
    createdBy = 'CLIENTE',
    targetTable = clientSelectedTable
  ) => {
    const formattedTable = formatTableNumber(targetTable)
    const storeId = store?.id && store.id.length === 36 ? store.id : STORE_UUID

    // Identificar status atual da mesa
    const currentTableObj = tables.find(
      (t) => formatTableNumber(t.table_number) === formattedTable
    )
    const currentStatus = currentTableObj?.status || 'LIVRE'

    // REGRA 1: Bloquear qualquer envio se status da mesa selecionada não for 'OCUPADA' (para CLIENTE)
    if (createdBy === 'CLIENTE' && currentStatus !== 'OCUPADA') {
      if (currentStatus === 'AGUARDANDO_CONFIRMACAO') {
        notify(
          `A Mesa ${formattedTable} aguarda aprovação do garçom antes de receber pedidos!`,
          true
        )
      } else {
        notify(
          `A Mesa ${formattedTable} está LIVRE. Solicite a abertura da mesa com o garçom primeiro!`,
          true
        )
      }
      return
    }

    // REGRA 1 (continuação): Se o garçom lançar manual em mesa 'LIVRE' (ou não ocupada),
    // muda automaticamente para 'OCUPADA' no Supabase e na interface
    let shouldUpdateTableToOcupada = false
    if (createdBy === 'GARCOM' && currentStatus !== 'OCUPADA') {
      shouldUpdateTableToOcupada = true
    }

    const guest = createdBy === 'CLIENTE' ? (clientGuestName || 'Cliente') : 'Garçom'

    const dbPayload = {
      store_id: storeId,
      table_number: formattedTable,
      product_id: product?.id && product.id.length === 36 ? product.id : null,
      product_name: product.name,
      qty,
      unit_price: product.price,
      guest_name: guest,
      station: (product.station || 'COZINHA').toUpperCase(),
      meat_point: product.has_meat_point ? (meatPoint || '') : '',
      notes: notes || '',
      status: 'PENDENTE',
      paid: false,
      created_by: createdBy,
    }

    const localId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `item-${Date.now()}`
    const newItem = {
      ...dbPayload,
      id: localId,
      created_at: new Date().toISOString(),
    }

    // Atualização otimista local de itens
    setTableOrderItems((prev) => [newItem, ...prev])

    // Se garçom lançou em mesa não ocupada, atualiza otimista da mesa para OCUPADA
    if (shouldUpdateTableToOcupada) {
      setTables((prev) =>
        prev.map((t) =>
          formatTableNumber(t.table_number) === formattedTable
            ? {
              ...t,
              status: 'OCUPADA',
              opened_by: t.opened_by || 'Garçom',
              verified: true,
            }
            : t
        )
      )
    }

    notify(
      shouldUpdateTableToOcupada
        ? `Mesa ${formattedTable} aberta como OCUPADA e pedido de ${product.name} enviado!`
        : `Pedido de ${product.name} enviado para a Mesa ${formattedTable}!`
    )

    try {
      // 1. Inserir item no Supabase
      const { data, error: insertErr } = await supabase.from('table_order_items').insert([dbPayload]).select()
      if (insertErr) {
        console.error('Erro ao salvar item de mesa no Supabase:', insertErr)
        notify(`Erro no Supabase ao salvar item: ${insertErr.message}`, true)
      } else if (data && data[0]) {
        setTableOrderItems((prev) => prev.map((item) => (item.id === localId ? data[0] : item)))
      }

      // 2. Se o garçom lançou em mesa LIVRE/não ocupada, atualiza status para 'OCUPADA' no Supabase
      if (shouldUpdateTableToOcupada || !currentTableObj?.opened_by) {
        const { error: tableErr } = await supabase
          .from('tables')
          .update({
            status: 'OCUPADA',
            opened_by: currentTableObj?.opened_by || 'Garçom',
            verified: true,
            updated_at: new Date().toISOString(),
          })
          .eq('table_number', formattedTable)

        if (tableErr) {
          console.error('Erro ao atualizar status da mesa para OCUPADA no Supabase:', tableErr)
          notify(`Erro no Supabase ao abrir mesa: ${tableErr.message}`, true)
        }
      }
    } catch (err) {
      console.error('Erro de conexão ao salvar pedido de mesa:', err)
      notify(`Erro de conexão ao salvar pedido: ${err.message}`, true)
    }
  }

  // Chamar Garçom (Mesa QR)
  const handleCallWaiter = async (tableNum, reason = 'Atendimento no salão') => {
    const formattedTable = formatTableNumber(tableNum)
    setTables((prev) =>
      prev.map((t) =>
        formatTableNumber(t.table_number) === formattedTable
          ? { ...t, waiter_call: true, call_reason: reason }
          : t
      )
    )
    notify(`🛎️ Garçom chamado para a Mesa ${formattedTable}!`)

    try {
      const { error } = await supabase
        .from('tables')
        .update({
          waiter_call: true,
          call_reason: reason,
          updated_at: new Date().toISOString(),
        })
        .eq('table_number', formattedTable)

      if (error) {
        console.error('Erro ao chamar garçom no Supabase:', error)
        notify(`Erro no Supabase ao chamar garçom: ${error.message}`, true)
      }
    } catch (err) {
      console.error('Erro de conexão ao chamar garçom:', err)
      notify(`Erro de conexão ao chamar garçom: ${err.message}`, true)
    }
  }

  // Atender Chamado do Garçom
  const handleDismissWaiterCall = async (tableNum) => {
    const formattedTable = formatTableNumber(tableNum)
    setTables((prev) =>
      prev.map((t) =>
        formatTableNumber(t.table_number) === formattedTable
          ? { ...t, waiter_call: false, call_reason: '' }
          : t
      )
    )
    notify(`Chamado da Mesa ${formattedTable} atendido.`)

    try {
      const { error } = await supabase
        .from('tables')
        .update({
          waiter_call: false,
          call_reason: '',
          updated_at: new Date().toISOString(),
        })
        .eq('table_number', formattedTable)

      if (error) {
        console.error('Erro ao atualizar chamado no Supabase:', error)
        notify(`Erro no Supabase ao atender chamado: ${error.message}`, true)
      }
    } catch (err) {
      console.error('Erro de conexão ao atender chamado:', err)
      notify(`Erro de conexão ao atender chamado: ${err.message}`, true)
    }
  }

  // Confirmar Abertura de Mesa (Garçom -> AGUARDANDO_CONFIRMACAO passa para OCUPADA)
  const handleConfirmTable = async (tableNum) => {
    const formattedTable = formatTableNumber(tableNum)
    setTables((prev) =>
      prev.map((t) =>
        formatTableNumber(t.table_number) === formattedTable
          ? { ...t, status: 'OCUPADA', verified: true }
          : t
      )
    )
    notify(`Mesa ${formattedTable} confirmada e aberta!`)

    try {
      const { error } = await supabase
        .from('tables')
        .update({
          status: 'OCUPADA',
          verified: true,
          updated_at: new Date().toISOString(),
        })
        .eq('table_number', formattedTable)

      if (error) {
        console.error('Erro ao confirmar mesa no Supabase:', error)
        notify(`Erro no Supabase ao confirmar mesa: ${error.message}`, true)
      }
    } catch (err) {
      console.error('Erro de conexão ao confirmar mesa:', err)
      notify(`Erro de conexão ao confirmar mesa: ${err.message}`, true)
    }
  }

  // Atualizar Status de Item da Comanda (KDS / Garçom)
  const handleUpdateItemStatus = async (itemId, newStatus) => {
    setTableOrderItems((prev) =>
      prev.map((item) => (item.id === itemId ? { ...item, status: newStatus } : item))
    )
    notify(`Item atualizado para: ${newStatus}`)

    try {
      const { error } = await supabase.from('table_order_items').update({ status: newStatus }).eq('id', itemId)
      if (error) {
        console.error('Erro ao atualizar status do item no Supabase:', error)
        notify(`Erro no Supabase ao atualizar item: ${error.message}`, true)
      }
    } catch (err) {
      console.error('Erro de conexão ao atualizar item:', err)
      notify(`Erro de conexão ao atualizar item: ${err.message}`, true)
    }
  }

  // Atualizar Status do Pedido de Delivery (KDS / Gestão)
  const handleUpdateDeliveryStatus = async (deliveryId, newStatus) => {
    setDeliveries((prev) =>
      prev.map((d) => (d.id === deliveryId ? { ...d, status: newStatus } : d))
    )
    notify(`Delivery atualizado para: ${newStatus}`)

    try {
      const { error } = await supabase.from('deliveries').update({ status: newStatus }).eq('id', deliveryId)
      if (error) {
        console.error('Erro ao atualizar delivery no Supabase:', error)
        notify(`Erro no Supabase ao atualizar delivery: ${error.message}`, true)
      }
    } catch (err) {
      console.error('Erro de conexão ao atualizar delivery:', err)
      notify(`Erro de conexão ao atualizar delivery: ${err.message}`, true)
    }
  }

  // Adicionar Ingrediente em Falta (Gestão)
  const handleAddMissingIngredient = async () => {
    if (!newMissingInput.trim()) return
    const ingName = newMissingInput.trim()
    if (missingIngredients.includes(ingName)) {
      notify('Esse ingrediente já está na lista de faltas!', true)
      return
    }

    const storeId = store?.id && store.id.length === 36 ? store.id : STORE_UUID
    setMissingIngredients((prev) => [...prev, ingName])
    setNewMissingInput('')
    notify(`⚠️ Ingrediente em falta cadastrado: ${ingName}`)

    try {
      const { error } = await supabase.from('missing_ingredients').insert([
        { store_id: storeId, ingredient_name: ingName },
      ])
      if (error) {
        console.error('Erro ao cadastrar ingrediente em falta no Supabase:', error)
        notify(`Erro no Supabase ao cadastrar falta: ${error.message}`, true)
      }
    } catch (err) {
      console.error('Erro de conexão ao cadastrar falta:', err)
      notify(`Erro de conexão ao cadastrar falta: ${err.message}`, true)
    }
  }

  // Remover Ingrediente em Falta (Gestão)
  const handleRemoveMissingIngredient = async (ingName) => {
    setMissingIngredients((prev) => prev.filter((i) => i !== ingName))
    notify(`Ingrediente reestabelecido: ${ingName}`)

    try {
      const { error } = await supabase.from('missing_ingredients').delete().eq('ingredient_name', ingName)
      if (error) {
        console.error('Erro ao remover ingrediente em falta no Supabase:', error)
        notify(`Erro no Supabase ao remover falta: ${error.message}`, true)
      }
    } catch (err) {
      console.error('Erro de conexão ao remover falta:', err)
      notify(`Erro de conexão ao remover falta: ${err.message}`, true)
    }
  }

  // Fechar Conta da Mesa e Salvar Snapshot no Histórico (Gestão / Caixa)
  // REGRA 2: Garante que os itens antigos daquela mesa em table_order_items sejam apagados (delete) antes de voltar status para 'LIVRE'
  const handleCloseTableBill = async (tableNum) => {
    const formattedTable = formatTableNumber(tableNum)
    const storeId = store?.id && store.id.length === 36 ? store.id : STORE_UUID
    const tableItems = tableOrderItems.filter(
      (i) => formatTableNumber(i.table_number) === formattedTable && !i.paid
    )
    const totalAmount = tableItems.reduce((acc, curr) => acc + curr.unit_price * curr.qty, 0)

    const dbPayload = {
      store_id: storeId,
      event_type: 'FECHAMENTO_MESA',
      table_number: formattedTable,
      summary: `Fechamento Mesa ${formattedTable} - Total R$ ${totalAmount.toFixed(2)} (${tableItems.length} itens)`,
      operator: 'Caixa / Gestor',
      can_reopen: true,
      snapshot_items: tableItems,
    }

    const localLogId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `log-${Date.now()}`
    const logEntry = {
      ...dbPayload,
      id: localLogId,
      created_at: new Date().toISOString(),
    }

    setHistoryLogs((prev) => [logEntry, ...prev])
    setTableOrderItems((prev) =>
      prev.filter((i) => formatTableNumber(i.table_number) !== formattedTable)
    )
    setTables((prev) =>
      prev.map((t) =>
        formatTableNumber(t.table_number) === formattedTable
          ? {
            ...t,
            status: 'LIVRE',
            opened_by: '',
            verified: false,
            guests: [],
            waiter_call: false,
            call_reason: '',
          }
          : t
      )
    )

    notify(`✅ Mesa ${formattedTable} finalizada! Conta total: R$ ${totalAmount.toFixed(2)}`)

    try {
      // 1. Salvar histórico com snapshot dos itens para auditoria/reabertura
      const { error: logErr } = await supabase.from('history_logs').insert([dbPayload])
      if (logErr) {
        console.error('Erro ao salvar histórico no Supabase:', logErr)
        notify(`Erro no Supabase ao registrar histórico: ${logErr.message}`, true)
      }

      // 2. Apagar (delete) itens antigos daquela mesa na tabela table_order_items
      const { error: deleteErr } = await supabase
        .from('table_order_items')
        .delete()
        .eq('table_number', formattedTable)

      if (deleteErr) {
        console.error('Erro ao apagar itens da mesa no Supabase:', deleteErr)
        notify(`Erro no Supabase ao apagar itens: ${deleteErr.message}`, true)
      }

      // 3. Voltar status da mesa para 'LIVRE' após deletar os itens
      const { error: tableErr } = await supabase
        .from('tables')
        .update({
          status: 'LIVRE',
          opened_by: '',
          verified: false,
          waiter_call: false,
          call_reason: '',
          updated_at: new Date().toISOString(),
        })
        .eq('table_number', formattedTable)

      if (tableErr) {
        console.error('Erro ao liberar mesa no Supabase:', tableErr)
        notify(`Erro no Supabase ao liberar mesa: ${tableErr.message}`, true)
      }
    } catch (err) {
      console.error('Erro de conexão ao fechar mesa no Supabase:', err)
      notify(`Erro de conexão ao fechar mesa: ${err.message}`, true)
    }
  }

  // Recusar Trote / Cancelar Abertura de Mesa (Garçom / Caixa)
  // REGRA 2: Apaga itens antigos (delete) antes de voltar status da mesa para 'LIVRE'
  const handleRejectTableTrote = async (tableNum) => {
    const formattedTable = formatTableNumber(tableNum)
    const storeId = store?.id && store.id.length === 36 ? store.id : STORE_UUID
    const tableItems = tableOrderItems.filter(
      (i) => formatTableNumber(i.table_number) === formattedTable
    )

    const dbPayload = {
      store_id: storeId,
      event_type: 'RECUSA_TROTE',
      table_number: formattedTable,
      summary: `Recusa de trote / cancelamento da Mesa ${formattedTable}${tableItems.length > 0 ? ` (${tableItems.length} itens descartados)` : ''
        }`,
      operator: 'Garçom / Caixa',
      can_reopen: false,
      snapshot_items: tableItems,
    }

    const localLogId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `log-${Date.now()}`
    const logEntry = {
      ...dbPayload,
      id: localLogId,
      created_at: new Date().toISOString(),
    }

    setHistoryLogs((prev) => [logEntry, ...prev])
    setTableOrderItems((prev) =>
      prev.filter((i) => formatTableNumber(i.table_number) !== formattedTable)
    )
    setTables((prev) =>
      prev.map((t) =>
        formatTableNumber(t.table_number) === formattedTable
          ? {
            ...t,
            status: 'LIVRE',
            opened_by: '',
            verified: false,
            guests: [],
            waiter_call: false,
            call_reason: '',
          }
          : t
      )
    )

    notify(`🚫 Mesa ${formattedTable}: Trote recusado e mesa liberada!`)

    try {
      // 1. Salvar registro de trote no histórico para auditoria
      const { error: logErr } = await supabase.from('history_logs').insert([dbPayload])
      if (logErr) {
        console.error('Erro ao salvar histórico de trote no Supabase:', logErr)
      }

      // 2. Apagar (delete) itens daquela mesa na tabela table_order_items
      const { error: deleteErr } = await supabase
        .from('table_order_items')
        .delete()
        .eq('table_number', formattedTable)

      if (deleteErr) {
        console.error('Erro ao apagar itens do trote no Supabase:', deleteErr)
        notify(`Erro no Supabase ao apagar itens: ${deleteErr.message}`, true)
      }

      // 3. Voltar status da mesa para 'LIVRE' após deletar os itens
      const { error: tableErr } = await supabase
        .from('tables')
        .update({
          status: 'LIVRE',
          opened_by: '',
          verified: false,
          waiter_call: false,
          call_reason: '',
          updated_at: new Date().toISOString(),
        })
        .eq('table_number', formattedTable)

      if (tableErr) {
        console.error('Erro ao voltar mesa para LIVRE no Supabase:', tableErr)
        notify(`Erro no Supabase ao liberar mesa: ${tableErr.message}`, true)
      }
    } catch (err) {
      console.error('Erro de conexão ao recusar trote:', err)
      notify(`Erro de conexão ao recusar trote: ${err.message}`, true)
    }
  }

  // Reabrir Mesa a partir de Snapshot do Histórico
  const handleReopenTableFromHistory = async (logItem) => {
    if (!logItem.can_reopen || !logItem.snapshot_items) return
    const formattedTable = formatTableNumber(logItem.table_number)
    const storeId = store?.id && store.id.length === 36 ? store.id : STORE_UUID

    setTableOrderItems((prev) => [...(logItem.snapshot_items || []), ...prev])
    setTables((prev) =>
      prev.map((t) =>
        formatTableNumber(t.table_number) === formattedTable ? { ...t, status: 'OCUPADA' } : t
      )
    )
    notify(`Mesa ${formattedTable} reaberta com snapshot de itens restaurados!`)

    try {
      const { error: tableErr } = await supabase
        .from('tables')
        .update({ status: 'OCUPADA', updated_at: new Date().toISOString() })
        .eq('table_number', formattedTable)

      if (tableErr) {
        console.error('Erro ao reabrir mesa no Supabase:', tableErr)
        notify(`Erro no Supabase ao reabrir mesa: ${tableErr.message}`, true)
      }

      if (logItem.snapshot_items && logItem.snapshot_items.length > 0) {
        const itemsToRestore = logItem.snapshot_items.map((i) => ({
          store_id: storeId,
          table_number: formattedTable,
          product_id: i.product_id && i.product_id.length === 36 ? i.product_id : null,
          product_name: i.product_name,
          qty: i.qty || 1,
          unit_price: i.unit_price,
          guest_name: i.guest_name || 'Cliente',
          station: (i.station || 'COZINHA').toUpperCase(),
          meat_point: i.meat_point || '',
          notes: i.notes || '',
          status: i.status || 'PENDENTE',
          paid: false,
          created_by: i.created_by || 'GARCOM',
        }))

        const { error: restoreErr } = await supabase.from('table_order_items').insert(itemsToRestore)
        if (restoreErr) {
          console.error('Erro ao restaurar itens da mesa no Supabase:', restoreErr)
          notify(`Erro ao restaurar itens da mesa: ${restoreErr.message}`, true)
        }
      }
    } catch (err) {
      console.error('Erro de conexão ao reabrir mesa:', err)
      notify(`Erro de conexão ao reabrir mesa: ${err.message}`, true)
    }
  }

  // Alternar Loja Aberta/Fechada (Gestão -> stores.is_open)
  const handleToggleStoreOpen = async () => {
    const nextStatus = !store.is_open
    const storeId = store?.id && store.id.length === 36 ? store.id : STORE_UUID
    setStore((prev) => ({ ...prev, is_open: nextStatus }))
    notify(
      nextStatus
        ? '🟢 Loja ABERTA para pedidos! Clientes já podem fazer pedidos de Delivery.'
        : '🔴 Loja FECHADA no momento! Novos pedidos de Delivery foram bloqueados.'
    )

    try {
      const { error } = await supabase.from('stores').update({ is_open: nextStatus }).eq('id', storeId)
      if (error) {
        console.error('Erro ao atualizar status da loja no Supabase:', error)
        notify(`Erro no Supabase ao atualizar status da loja: ${error.message}`, true)
      }
    } catch (err) {
      console.error('Erro de conexão ao atualizar status da loja:', err)
      notify(`Erro de conexão ao atualizar loja: ${err.message}`, true)
    }
  }

  // Salvar Configurações Gerais da Loja & Pagamentos (is_open, pix_key, motoboy_whatsapp na tabela stores)
  const handleSaveStoreSettings = async (e) => {
    if (e && e.preventDefault) e.preventDefault()
    const storeId = store?.id && store.id.length === 36 ? store.id : STORE_UUID
    const nextPixKey = String(
      settingsDraft.pix_key !== null ? settingsDraft.pix_key : store.pix_key || ''
    ).trim()
    const nextMotoboy = String(
      settingsDraft.motoboy_whatsapp !== null ? settingsDraft.motoboy_whatsapp : store.motoboy_whatsapp || ''
    ).trim()

    setIsSavingStoreSettings(true)
    setStore((prev) => ({
      ...prev,
      pix_key: nextPixKey,
      motoboy_whatsapp: nextMotoboy,
    }))

    try {
      const { error } = await supabase
        .from('stores')
        .update({
          is_open: Boolean(store.is_open),
          pix_key: nextPixKey || null,
          motoboy_whatsapp: nextMotoboy,
        })
        .eq('id', storeId)

      if (error) {
        console.error('Erro ao salvar configurações da loja no Supabase:', error)
        notify(`Erro no Supabase ao salvar configurações: ${error.message}`, true)
      } else {
        setSettingsDraft({ pix_key: null, motoboy_whatsapp: null })
        notify('✅ Configurações da loja, Chave Pix e WhatsApp do Motoqueiro salvos no Supabase!')
      }
    } catch (err) {
      console.error('Erro de conexão ao salvar configurações da loja:', err)
      notify(`Erro de conexão ao salvar configurações: ${err.message}`, true)
    } finally {
      setIsSavingStoreSettings(false)
    }
  }

  // Editar campo de um bairro no Editor de Taxas de Entrega
  const handleZoneFieldChange = (zoneId, field, rawValue) => {
    setZonesDraft((prev) => {
      const base = prev !== null ? prev : storeDeliveryZones
      return base.map((z) => (z.id === zoneId ? { ...z, [field]: rawValue } : z))
    })
  }

  // Adicionar novo bairro à lista de delivery_zones
  const handleAddDeliveryZone = () => {
    setZonesDraft((prev) => {
      const base = prev !== null ? prev : storeDeliveryZones
      const newZone = {
        id: `bairro-${Date.now()}`,
        name: `Novo Bairro ${base.length + 1}`,
        fee: 6.0,
        eta: '25-35 min',
      }
      return [...base, newZone]
    })
  }

  // Remover bairro da lista de delivery_zones
  const handleRemoveDeliveryZone = (zoneId) => {
    setZonesDraft((prev) => {
      const base = prev !== null ? prev : storeDeliveryZones
      if (base.length <= 1) {
        notify('Mantenha pelo menos 1 bairro de entrega cadastrado!', true)
        return base
      }
      return base.filter((z) => z.id !== zoneId)
    })
  }

  // Salvar delivery_zones na tabela stores do Supabase
  const handleSaveDeliveryZones = async () => {
    const storeId = store?.id && store.id.length === 36 ? store.id : STORE_UUID
    const rawList = zonesDraft !== null ? zonesDraft : storeDeliveryZones

    const normalizedZones = rawList.map((z, idx) => {
      const parsedFee = parseFloat(String(z.fee ?? 0).replace(',', '.'))
      return {
        id: String(z.id || `bairro-${idx + 1}`).trim(),
        name: String(z.name || `Bairro ${idx + 1}`).trim() || `Bairro ${idx + 1}`,
        eta: String(z.eta || '25-35 min').trim() || '25-35 min',
        fee: isNaN(parsedFee) || parsedFee < 0 ? 0 : Number(parsedFee.toFixed(2)),
      }
    })

    const baseFee = normalizedZones[0]?.fee ?? store.base_delivery_fee ?? 5.0

    setIsSavingZones(true)
    setStore((prev) => ({
      ...prev,
      delivery_zones: normalizedZones,
      base_delivery_fee: baseFee,
    }))

    try {
      const { error } = await supabase
        .from('stores')
        .update({
          delivery_zones: normalizedZones,
          base_delivery_fee: baseFee,
        })
        .eq('id', storeId)

      if (error) {
        console.error('Erro ao salvar taxas de entrega por bairro no Supabase:', error)
        notify(`Erro no Supabase ao salvar taxas por bairro: ${error.message}`, true)
      } else {
        setZonesDraft(null)
        notify('✅ Taxas de entrega por bairro salvas no Supabase e atualizadas no Checkout!')
      }
    } catch (err) {
      console.error('Erro de conexão ao salvar taxas de entrega:', err)
      notify(`Erro de conexão ao salvar taxas por bairro: ${err.message}`, true)
    } finally {
      setIsSavingZones(false)
    }
  }

  // Total de chamados ativos de garçom
  const activeWaiterCalls = useMemo(() => tables.filter((t) => t.waiter_call), [tables])

  // Total de itens pendentes na cozinha KDS
  const activeKdsCount = useMemo(
    () => tableOrderItems.filter((i) => i.status === 'PENDENTE' || i.status === 'PREPARANDO').length,
    [tableOrderItems]
  )

  // Mesa atualmente selecionada no modo Cliente
  const selectedTableObj = useMemo(
    () =>
      tables.find(
        (t) => formatTableNumber(t.table_number) === formatTableNumber(clientSelectedTable)
      ) || { table_number: formatTableNumber(clientSelectedTable), status: 'LIVRE' },
    [tables, clientSelectedTable]
  )

  return (
    <div
      className={`min-h-screen flex flex-col font-sans selection:bg-[#FF5A1F] selection:text-white ${effectiveView === 'cliente'
        ? 'pa-client bg-[#FAF9F6] text-stone-800'
        : 'pa-ops bg-[#0B0F19] text-slate-100'
        }`}
    >
      {/* Toast de Notificação (Topo no Mobile para não cobrir a barra inferior; Canto inferior no Desktop) */}
      {toast && (
        <div
          className={`fixed top-3 inset-x-3 sm:inset-x-auto sm:top-auto sm:bottom-5 sm:right-5 z-[60] max-w-md mx-auto sm:mx-0 flex items-center gap-2.5 px-4 py-3 font-semibold rounded-2xl shadow-2xl transition-all ${toast.isError
            ? 'bg-rose-600 text-white border border-rose-400 animate-pulse'
            : 'bg-amber-500 text-slate-950 animate-bounce'
            }`}
        >
          {toast.isError ? (
            <AlertTriangle className="w-5 h-5 shrink-0 text-white" />
          ) : (
            <CheckCircle className="w-5 h-5 shrink-0" />
          )}
          <span className="text-sm">{toast.msg}</span>
        </div>
      )}

      {/* TOP HEADER */}
      <header
        className={`border-b backdrop-blur sticky top-0 z-40 px-4 sm:px-6 py-2.5 ${
          effectiveView === 'cliente'
            ? 'border-slate-800 bg-slate-900/95 shadow-[0_1px_0_rgba(28,25,23,0.04)]'
            : 'border-white/5 bg-[#0B0F19]/95'
        }`}
      >
        <div className="max-w-7xl mx-auto flex flex-col lg:flex-row items-center justify-between gap-2.5 lg:gap-3">
          {/* Logotipo Oficial PedeAqui & Estabelecimento */}
          <div className="flex items-center gap-3 w-full lg:w-auto justify-between lg:justify-start min-w-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <PedeAquiLogo
                size={32}
                theme={effectiveView === 'cliente' ? 'light' : 'dark'}
                showCity={false}
              />
              <div className="h-7 w-px bg-slate-700/60 hidden sm:block shrink-0" />
              <div className="min-w-0 hidden sm:block">
                <div className="flex items-center gap-1.5">
                  <StoreIcon className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <h1 className="text-sm font-bold text-white tracking-tight truncate max-w-[170px] xl:max-w-[210px]">
                    {store.name}
                  </h1>
                  <span
                    className={`px-2 py-0.5 text-[10px] uppercase font-bold rounded-full shrink-0 whitespace-nowrap ${store.is_open
                      ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                      : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                      }`}
                  >
                    {store.is_open ? 'Aberto' : 'Fechado'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 truncate max-w-[240px]">
                  📍 {store.city} &bull; {store.category}
                </p>
              </div>
            </div>

            {/* Status Realtime Mobile / Tablet Badge */}
            <div className="flex lg:hidden items-center gap-1.5 text-xs text-slate-400 shrink-0 whitespace-nowrap">
              <Radio
                className={`w-3.5 h-3.5 ${realtimeStatus === 'SUBSCRIBED' ? 'text-emerald-400 animate-pulse' : 'text-amber-400'
                  }`}
              />
              <span className="text-[11px] font-mono">{realtimeStatus}</span>
            </div>
          </div>

          {/* Seletor das 4 Visões - Exclusivo para Equipe Autenticada */}
          {staffSession ? (
            <nav className="flex flex-wrap md:flex-nowrap items-center justify-center gap-1 p-1 bg-slate-950/80 rounded-xl border border-slate-800 w-full lg:w-auto md:overflow-visible shrink-0">
              <button
                onClick={() => setActiveView('cliente')}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${effectiveView === 'cliente'
                  ? 'bg-amber-500 text-slate-950 font-bold shadow-md'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
                  }`}
              >
                <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                <span>Cardápio</span>
              </button>

              <button
                onClick={() => setActiveView('garcom')}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all relative whitespace-nowrap shrink-0 cursor-pointer ${effectiveView === 'garcom'
                  ? 'bg-amber-500 text-slate-950 font-bold shadow-md'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
                  }`}
              >
                <UserCheck className="w-3.5 h-3.5 shrink-0" />
                <span>App Garçom</span>
                {activeWaiterCalls.length > 0 && (
                  <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping absolute top-1 right-1" />
                )}
              </button>

              <button
                onClick={() => setActiveView('kds')}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap shrink-0 relative cursor-pointer ${effectiveView === 'kds'
                  ? 'bg-amber-500 text-slate-950 font-bold shadow-md'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
                  }`}
              >
                <Flame className="w-3.5 h-3.5 shrink-0" />
                <span>Cozinha KDS</span>
                {activeKdsCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-400 text-slate-950 font-bold">
                    {activeKdsCount}
                  </span>
                )}
              </button>

              <button
                onClick={() => setActiveView('gestao')}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${effectiveView === 'gestao'
                  ? 'bg-amber-500 text-slate-950 font-bold shadow-md'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
                  }`}
              >
                <LayoutDashboard className="w-3.5 h-3.5 shrink-0" />
                <span>Caixa & Gestão</span>
              </button>

              <button
                onClick={handleStaffLogout}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-rose-400 hover:text-white hover:bg-rose-500/20 transition-all whitespace-nowrap shrink-0 font-semibold cursor-pointer"
                title="Sair da Área da Equipe"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span>Sair</span>
              </button>
            </nav>
          ) : (
            <div className="hidden sm:flex items-center gap-2">
              <span className="px-3.5 py-1 rounded-full bg-slate-800/60 border border-slate-700/60 text-slate-300 font-medium text-xs whitespace-nowrap">
                Cardápio & Pedidos Online
              </span>
            </div>
          )}

          {/* Realtime Status Desktop */}
          <div className="hidden lg:flex items-center gap-2 shrink-0 whitespace-nowrap">
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800/70 border border-slate-700/80 text-xs whitespace-nowrap">
              <Radio
                className={`w-3.5 h-3.5 shrink-0 ${realtimeStatus === 'SUBSCRIBED' ? 'text-emerald-400 animate-pulse' : 'text-amber-400'
                  }`}
              />
              <span className="text-slate-400 text-[11px]">Realtime:</span>
              <span className="font-semibold text-emerald-400 font-mono text-[11px]">{realtimeStatus}</span>
            </div>

            <button
              onClick={() => fetchAllData(true)}
              disabled={loading}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors shrink-0 cursor-pointer"
              title="Recarregar dados do Supabase"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </header>

      {/* ===================================================================== */}
      {/* CORPO PRINCIPAL DE ACORDO COM A VISÃO SELECIONADA                     */}
      {/* ===================================================================== */}
      <main className="max-w-7xl mx-auto w-full px-4 sm:px-6 py-6 flex-1 flex flex-col gap-6">

        {/* ----------------------------------------------------------------- */}
        {/* VISÃO 1: CLIENTE DELIVERY / MESA QR                                */}
        {/* ----------------------------------------------------------------- */}
        {effectiveView === 'cliente' && (
          <div className="flex flex-col gap-6">
            {/* Hero acolhedor do estabelecimento (Identidade PedeAqui) */}
            <div
              className="relative overflow-hidden rounded-3xl p-5 sm:p-6 shadow-[0_18px_40px_-18px_rgba(255,90,31,0.55)]"
              style={{ backgroundImage: `linear-gradient(120deg, ${BRAND.brasa} 0%, #FF7A2F 45%, ${BRAND.ambar} 100%)` }}
            >
              <div className="absolute -right-10 -top-10 w-40 h-40 rounded-full bg-white/15" aria-hidden="true" />
              <div className="absolute right-5 bottom-3 text-6xl sm:text-7xl" aria-hidden="true">
                🍔
              </div>
              <div className="relative max-w-[75%] space-y-1.5">
                <span
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/20 text-[10px] font-bold uppercase tracking-wider"
                  style={{ color: '#FFFFFF' }}
                >
                  {store.is_open ? '🟢 Aberto agora' : '🔴 Fechado no momento'} &bull; {store.delivery_time || '25-35 min'}
                </span>
                <h2 className="text-xl sm:text-2xl font-extrabold leading-tight" style={{ color: '#FFFFFF' }}>
                  {store.name}
                </h2>
                <p className="text-xs sm:text-sm font-medium" style={{ color: 'rgba(255,255,255,0.9)' }}>
                  📍 {store.city} &bull; {store.category}
                </p>
              </div>
            </div>

            {/* Aviso Claro de Estabelecimento Fechado na Visão do Cliente */}
            {!store.is_open && (
              <div className="p-4 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-rose-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-lg">
                <div className="flex items-start sm:items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-rose-500/20 border border-rose-500/30 text-rose-400 shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-extrabold text-white text-sm sm:text-base flex items-center gap-2">
                      <span>Estabelecimento Fechado no Momento</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] uppercase bg-rose-500 text-white font-bold">
                        Delivery Pausado
                      </span>
                    </h3>
                    <p className="text-xs text-rose-200/90 mt-0.5 leading-relaxed">
                      No momento não estamos recebendo novos pedidos de Delivery. Você pode consultar nosso cardápio livremente e voltar assim que abrirmos!
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* Seletor Sub-modo: Delivery vs Mesa QR (Mobile-First 360px-430px) */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-800 pb-4 gap-3">
              <div className="grid grid-cols-2 sm:flex items-center gap-1.5 sm:gap-2 bg-slate-900 p-1.5 rounded-xl border border-slate-800 w-full sm:w-auto">
                <button
                  onClick={() => setClientSubMode('delivery')}
                  className={`min-h-[44px] flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer ${clientSubMode === 'delivery'
                    ? 'bg-amber-500 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-white'
                    }`}
                >
                  <Truck className="w-4 h-4 shrink-0" />
                  <span className="truncate">Delivery / Em Casa</span>
                </button>
                <button
                  onClick={() => setClientSubMode('mesa')}
                  className={`min-h-[44px] flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all cursor-pointer ${clientSubMode === 'mesa'
                    ? 'bg-amber-500 text-slate-950 shadow'
                    : 'text-slate-400 hover:text-white'
                    }`}
                >
                  <QrCode className="w-4 h-4 shrink-0" />
                  <span className="truncate">No Salão (Mesa QR)</span>
                </button>
              </div>

              {clientSubMode === 'mesa' && (
                <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 sm:gap-3 w-full sm:w-auto">
                  {isTableLocked ? (
                    <div className="min-h-[40px] flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold text-xs shadow-sm">
                      <QrCode className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span>Mesa {formatTableNumber(clientSelectedTable)} (QR Code Ativo)</span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-xs text-slate-300">
                      <span>Mesa atual:</span>
                      <select
                        value={formatTableNumber(clientSelectedTable)}
                        onChange={(e) => setClientSelectedTable(formatTableNumber(e.target.value))}
                        className="min-h-[40px] bg-slate-800 border border-slate-700 text-amber-400 font-bold px-3 py-1.5 rounded-lg text-xs outline-none"
                      >
                        {tables.map((t) => {
                          const num = formatTableNumber(t.table_number)
                          return (
                            <option key={num} value={num}>
                              Mesa {num} ({t.status})
                            </option>
                          )
                        })}
                      </select>
                    </div>
                  )}
                  <button
                    onClick={() => handleCallWaiter(clientSelectedTable, 'Dúvida no cardápio')}
                    className="min-h-[40px] flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-500/20 text-rose-400 border border-rose-500/40 text-xs font-semibold hover:bg-rose-500/30 active:scale-95 transition-all cursor-pointer"
                  >
                    <Bell className="w-3.5 h-3.5 shrink-0" />
                    <span>Chamar Garçom</span>
                  </button>
                </div>
              )}
            </div>

            {/* Grid: Cardápio de Produtos + Carrinho/Comanda */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Coluna 1 & 2: Catálogo de Produtos */}
              <div className="lg:col-span-2 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-bold text-white flex items-center gap-2">
                    <Utensils className="w-5 h-5 text-amber-400" />
                    Cardápio do Estabelecimento
                  </h2>
                  <span className="text-xs text-slate-400">
                    {products.length} itens disponíveis
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {products.map((prod) => {
                    // Checar se produto tem ingrediente em falta
                    const missingIngs = (prod.ingredients || []).filter((ing) =>
                      missingIngredients.some((m) => m.toLowerCase() === ing.toLowerCase())
                    )
                    const hasMissing = missingIngs.length > 0

                    return (
                      <div
                        key={prod.id}
                        className={`pa-product-card p-4 rounded-2xl bg-slate-900/80 border transition-all flex flex-col justify-between gap-3 ${hasMissing ? 'border-rose-500/50 bg-rose-950/10' : 'border-slate-800 hover:border-slate-700'
                          }`}
                      >
                        <div>
                          <div className="flex items-start gap-3">
                            {/* Emoji apetitoso do prato */}
                            <div
                              className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl flex items-center justify-center text-3xl sm:text-4xl shrink-0"
                              style={{
                                background: 'linear-gradient(135deg, rgba(255,90,31,0.14), rgba(245,158,11,0.18))',
                                border: '1px solid rgba(255,90,31,0.18)',
                              }}
                              aria-hidden="true"
                            >
                              {getProductEmoji(prod)}
                            </div>
                            <div className="flex-1 min-w-0 flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <span className="text-[11px] font-semibold text-amber-400 uppercase tracking-wider">
                                  {prod.category}
                                </span>
                                <h3 className="text-base font-extrabold text-white mt-0.5 leading-snug">{prod.name}</h3>
                              </div>
                              <span className="pa-price text-sm font-extrabold text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-lg border border-emerald-500/20 shrink-0">
                                R$ {prod.price.toFixed(2)}
                              </span>
                            </div>
                          </div>

                          <p className="text-xs text-slate-400 mt-2 line-clamp-2 leading-relaxed">
                            {prod.description}
                          </p>

                          {/* Alerta de Ingrediente em Falta AUTOMÁTICO */}
                          {hasMissing && (
                            <div className="mt-3 flex items-center gap-1.5 px-2.5 py-1 rounded bg-rose-500/20 text-rose-300 text-xs font-semibold border border-rose-500/30">
                              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                              <span>Ingrediente em falta: {missingIngs.join(', ')}</span>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-slate-800/80">
                          <span className="text-[11px] text-slate-500">
                            Estação: <strong className="text-slate-300">{prod.station}</strong>
                          </span>

                          {clientSubMode === 'delivery' && !store.is_open ? (
                            <button
                              type="button"
                              onClick={() =>
                                notify('🔴 A loja está fechada no momento para novos pedidos de delivery!', true)
                              }
                              className="min-h-[40px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 text-rose-300 border border-rose-500/30 font-bold text-xs opacity-80 cursor-not-allowed"
                            >
                              <Lock className="w-3.5 h-3.5" />
                              <span>Loja Fechada</span>
                            </button>
                          ) : (
                            <button
                              onClick={() => {
                                setSelectedProductForModal(prod)
                                setOrderQty(1)
                                setSelectedMeatPoint('Ao Ponto')
                                setOrderNotes('')
                              }}
                              className="min-h-[40px] flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition-transform active:scale-95 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5 stroke-[3]" />
                              {clientSubMode === 'delivery' ? 'Adicionar' : 'Pedir na Mesa'}
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Coluna 3: Carrinho Delivery OU Comanda Mesa QR */}
              <div className="rounded-2xl bg-slate-900/80 border border-slate-800 p-5 flex flex-col justify-between">
                {clientSubMode === 'delivery' ? (
                  /* Modo Delivery: Carrinho e Checkout */
                  <div className="space-y-4">
                    <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                      <h3 className="font-bold text-white flex items-center gap-2">
                        <ShoppingBag className="w-5 h-5 text-amber-400" />
                        Seu Carrinho Delivery
                      </h3>
                      <span className="text-xs text-slate-400">{cart.length} item(ns)</span>
                    </div>

                    {cart.length === 0 ? (
                      <div className="py-10 text-center text-slate-500 text-xs">
                        <ShoppingBag className="w-8 h-8 mx-auto mb-2 opacity-30 stroke-1" />
                        Seu carrinho está vazio. Adicione itens para pedir!
                      </div>
                    ) : (
                      <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                        {cart.map((item, idx) => (
                          <div
                            key={item.id}
                            className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800/80 text-xs flex items-center justify-between gap-2"
                          >
                            <div>
                              <div className="font-semibold text-white">
                                {item.qty}x {item.product.name}
                              </div>
                              {item.meat_point && (
                                <div className="text-[11px] text-amber-400">Ponto: {item.meat_point}</div>
                              )}
                              {item.notes && (
                                <div className="text-[11px] text-slate-400">Obs: {item.notes}</div>
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-slate-200">
                                R$ {item.subtotal.toFixed(2)}
                              </span>
                              <button
                                onClick={() => setCart((prev) => prev.filter((_, i) => i !== idx))}
                                className="text-slate-500 hover:text-rose-400"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Formulário de Entrega */}
                    <form onSubmit={handleCheckoutDelivery} className="space-y-3 pt-3 border-t border-slate-800">
                      {!store.is_open && (
                        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                          <span>Loja fechada no momento. Novos pedidos de delivery estão bloqueados.</span>
                        </div>
                      )}

                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Seu Nome *</label>
                        <input
                          type="text"
                          required
                          disabled={!store.is_open}
                          value={deliveryForm.name}
                          onChange={(e) => setDeliveryForm({ ...deliveryForm, name: e.target.value })}
                          placeholder="Ex: Gabriel Souza"
                          className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-xs text-slate-400 block mb-1">Telefone / WhatsApp</label>
                          <input
                            type="text"
                            disabled={!store.is_open}
                            value={deliveryForm.phone}
                            onChange={(e) => setDeliveryForm({ ...deliveryForm, phone: e.target.value })}
                            placeholder="(73) 99999-9999"
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                          />
                        </div>
                        <div>
                          <label className="text-xs text-slate-400 block mb-1">Tipo</label>
                          <select
                            disabled={!store.is_open}
                            value={deliveryForm.mode}
                            onChange={(e) => setDeliveryForm({ ...deliveryForm, mode: e.target.value })}
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                          >
                            <option value="ENTREGA">Entrega em Casa</option>
                            <option value="RETIRADA">Retirada no Balcão</option>
                          </select>
                        </div>
                      </div>

                      {deliveryForm.mode === 'ENTREGA' && (
                        <>
                          <div>
                            <label className="text-xs text-slate-400 block mb-1">Bairro / Região de Entrega *</label>
                            <select
                              disabled={!store.is_open}
                              value={selectedDeliveryZone?.id || ''}
                              onChange={(e) => {
                                const zone = storeDeliveryZones.find((z) => z.id === e.target.value)
                                setDeliveryForm({
                                  ...deliveryForm,
                                  zone_id: e.target.value,
                                  neighborhood: zone?.name || deliveryForm.neighborhood,
                                })
                              }}
                              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                            >
                              {storeDeliveryZones.map((zone) => (
                                <option key={zone.id} value={zone.id}>
                                  {zone.name} — R$ {Number(zone.fee || 0).toFixed(2)} ({zone.eta || '25-35 min'})
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="text-xs text-slate-400 block mb-1">Endereço (Rua e Número) *</label>
                            <input
                              type="text"
                              disabled={!store.is_open}
                              value={deliveryForm.address}
                              onChange={(e) => setDeliveryForm({ ...deliveryForm, address: e.target.value })}
                              placeholder="Ex: Rua Castro Alves, nº 120"
                              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                            />
                          </div>

                          <div>
                            <label className="text-xs text-slate-400 block mb-1">Ponto de Referência (opcional)</label>
                            <input
                              type="text"
                              disabled={!store.is_open}
                              value={deliveryForm.reference_point}
                              onChange={(e) => setDeliveryForm({ ...deliveryForm, reference_point: e.target.value })}
                              placeholder="Ex: Próximo à Igreja Matriz"
                              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                            />
                          </div>
                        </>
                      )}

                      <div className="grid grid-cols-1 gap-2">
                        <div>
                          <label className="text-xs text-slate-400 block mb-1">Forma de Pagamento</label>
                          <select
                            disabled={!store.is_open}
                            value={deliveryForm.payment_method}
                            onChange={(e) => setDeliveryForm({ ...deliveryForm, payment_method: e.target.value })}
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                          >
                            <option value="PIX_APP">PIX Online (QR Code / Copia e Cola)</option>
                            <option value="CARTAO_ENTREGA">Cartão na Entrega (Maquininha)</option>
                            <option value="DINHEIRO">Dinheiro na Entrega</option>
                          </select>
                        </div>

                        {deliveryForm.payment_method === 'DINHEIRO' && (
                          <div>
                            <label className="text-xs text-slate-400 block mb-1">Troco para quanto? (R$)</label>
                            <input
                              type="text"
                              disabled={!store.is_open}
                              value={deliveryForm.change_for}
                              onChange={(e) => setDeliveryForm({ ...deliveryForm, change_for: e.target.value })}
                              placeholder="Ex: 50,00 (deixe vazio se não precisar)"
                              className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                            />
                          </div>
                        )}
                      </div>

                      <div className="pt-2 border-t border-slate-800 space-y-1 text-xs">
                        <div className="flex justify-between text-slate-400">
                          <span>Subtotal:</span>
                          <span>
                            R$ {cart.reduce((sum, item) => sum + item.subtotal, 0).toFixed(2)}
                          </span>
                        </div>
                        <div className="flex justify-between text-slate-400">
                          <span className="truncate pr-2">
                            Taxa ({deliveryForm.mode === 'ENTREGA' ? selectedDeliveryZone?.name || 'Entrega' : 'Retirada'}):
                          </span>
                          <span className="shrink-0 font-semibold text-slate-200">
                            R$ {currentDeliveryFee.toFixed(2)}
                          </span>
                        </div>
                        <div className="flex justify-between text-base font-bold text-amber-400 pt-1">
                          <span>Total:</span>
                          <span>
                            R${' '}
                            {(
                              cart.reduce((sum, item) => sum + item.subtotal, 0) + currentDeliveryFee
                            ).toFixed(2)}
                          </span>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={cart.length === 0 || !store.is_open}
                        className={`w-full py-2.5 rounded-xl font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-50 ${!store.is_open
                          ? 'bg-slate-800 text-rose-300 border border-rose-500/30 cursor-not-allowed'
                          : 'bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 cursor-pointer'
                          }`}
                      >
                        {!store.is_open ? 'Loja Fechada no Momento' : 'Confirmar e Enviar Pedido'}
                      </button>
                    </form>
                  </div>
                ) : (
                  /* Modo Mesa QR: Comanda Compartilhada da Mesa */
                  <div className="space-y-4">
                    <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                      <div>
                        <h3 className="font-bold text-white flex items-center gap-2">
                          <QrCode className="w-5 h-5 text-amber-400" />
                          Comanda da Mesa {formatTableNumber(clientSelectedTable)}
                        </h3>
                        <span className="text-[11px] text-slate-400">
                          Salão &bull; Sincronização em Tempo Real
                        </span>
                      </div>

                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${selectedTableObj.status === 'OCUPADA'
                          ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                          : selectedTableObj.status === 'AGUARDANDO_CONFIRMACAO'
                            ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30 animate-pulse'
                            : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                          }`}
                      >
                        {selectedTableObj.status}
                      </span>
                    </div>

                    {/* Status de Abertura da Mesa */}
                    {selectedTableObj.status === 'LIVRE' && (
                      <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                        <div className="text-xs text-amber-300 font-medium leading-relaxed">
                          Esta mesa está <strong className="text-white">LIVRE</strong>. Solicite a abertura ou faça seu pedido para o garçom aprovar.
                        </div>
                        <button
                          onClick={() => handleRequestOpenTable(clientSelectedTable)}
                          className="w-full py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs uppercase tracking-wide transition-all shadow"
                        >
                          Solicitar Abertura da Mesa {formatTableNumber(clientSelectedTable)}
                        </button>
                      </div>
                    )}

                    {selectedTableObj.status === 'AGUARDANDO_CONFIRMACAO' && (
                      <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-medium flex items-center gap-2.5 animate-pulse">
                        <Clock className="w-4 h-4 shrink-0 text-amber-400" />
                        <span>Abertura solicitada! Aguardando o garçom aprovar no salão...</span>
                      </div>
                    )}

                    <div className="space-y-2">
                      <label className="text-xs text-slate-400 block">Seu Nome na Mesa:</label>
                      <input
                        type="text"
                        value={clientGuestName}
                        onChange={(e) => setClientGuestName(e.target.value)}
                        placeholder="Ex: João"
                        className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-white focus:border-amber-500 outline-none"
                      />
                    </div>

                    {/* Itens já pedidos para esta mesa */}
                    <div className="space-y-2">
                      <span className="text-xs font-semibold text-slate-300 block">
                        Pedidos desta Mesa ({tableOrderItems.filter((i) => formatTableNumber(i.table_number) === formatTableNumber(clientSelectedTable)).length}):
                      </span>

                      <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                        {tableOrderItems
                          .filter((i) => formatTableNumber(i.table_number) === formatTableNumber(clientSelectedTable))
                          .map((item) => (
                            <div
                              key={item.id}
                              className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 text-xs space-y-1"
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-semibold text-white">
                                  {item.qty}x {item.product_name}
                                </span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${item.status === 'PENDENTE'
                                    ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                                    : item.status === 'PREPARANDO'
                                      ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                                      : item.status === 'PRONTO'
                                        ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                        : 'bg-slate-700 text-slate-300'
                                    }`}
                                >
                                  {item.status}
                                </span>
                              </div>
                              <div className="flex items-center justify-between text-[11px] text-slate-400">
                                <span>Por: {item.guest_name}</span>
                                <span className="font-medium text-slate-200">
                                  R$ {(item.unit_price * item.qty).toFixed(2)}
                                </span>
                              </div>
                              {item.meat_point && (
                                <div className="text-[10px] text-amber-400 font-mono">
                                  Ponto: {item.meat_point}
                                </div>
                              )}
                              {item.notes && (
                                <div className="text-[10px] text-slate-400 italic">
                                  Obs: {item.notes}
                                </div>
                              )}
                            </div>
                          ))}
                      </div>

                      {/* Total Consumido na Mesa e Pagamento PIX */}
                      {(() => {
                        const currentTableNum = formatTableNumber(clientSelectedTable)
                        const mesaItems = tableOrderItems.filter(
                          (i) => formatTableNumber(i.table_number) === currentTableNum && !i.paid
                        )
                        const totalMesa = mesaItems.reduce((sum, i) => sum + i.unit_price * i.qty, 0)

                        const guestClean = (clientGuestName || '').trim().toLowerCase()
                        const myItems = guestClean
                          ? mesaItems.filter((i) => (i.guest_name || '').trim().toLowerCase() === guestClean)
                          : []
                        const myTotal = myItems.reduce((sum, i) => sum + i.unit_price * i.qty, 0)

                        return (
                          <div className="pt-3 border-t border-slate-800 space-y-3">
                            <div className="flex justify-between items-center text-sm font-bold">
                              <span className="text-slate-300">Total Aberto na Mesa:</span>
                              <span className="text-amber-400 text-base font-extrabold">
                                R$ {totalMesa.toFixed(2)}
                              </span>
                            </div>

                            {guestClean && myTotal > 0 && myTotal < totalMesa && (
                              <div className="flex justify-between items-center text-xs text-slate-300 bg-slate-950/70 p-2.5 rounded-xl border border-slate-800">
                                <span className="flex items-center gap-1.5">
                                  <span>👤 Sua parte</span>
                                  <strong className="text-white">({clientGuestName}):</strong>
                                </span>
                                <span className="font-bold text-emerald-400 text-sm">
                                  R$ {myTotal.toFixed(2)}
                                </span>
                              </div>
                            )}

                            {totalMesa > 0 && (
                              <div className="space-y-2 pt-1">
                                {guestClean && myTotal > 0 && myTotal < totalMesa && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setShowMobileBagSheet(false)
                                      setPixModal({
                                        isOpen: true,
                                        title: `Pagamento PIX • Mesa ${currentTableNum} (${clientGuestName})`,
                                        amount: myTotal,
                                        tableNumber: currentTableNum,
                                        txid: `MESA${currentTableNum}`,
                                        isDelivery: false,
                                        guestName: clientGuestName,
                                      })
                                    }}
                                    className="w-full min-h-[44px] py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs uppercase tracking-wide flex items-center justify-center gap-2 transition-all shadow-md cursor-pointer"
                                  >
                                    <QrCode className="w-4 h-4 shrink-0" />
                                    <span>Pagar Minha Parte (R$ {myTotal.toFixed(2)}) via PIX</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => {
                                    setShowMobileBagSheet(false)
                                    setPixModal({
                                      isOpen: true,
                                      title: `Pagamento PIX Total • Mesa ${currentTableNum}`,
                                      amount: totalMesa,
                                      tableNumber: currentTableNum,
                                      txid: `MESA${currentTableNum}`,
                                      isDelivery: false,
                                      guestName: clientGuestName,
                                    })
                                  }}
                                  className="w-full min-h-[44px] py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-bold text-xs uppercase tracking-wide flex items-center justify-center gap-2 transition-all shadow-md cursor-pointer"
                                >
                                  <QrCode className="w-4 h-4 shrink-0" />
                                  <span>Pagar Conta Total (R$ {totalMesa.toFixed(2)}) via PIX</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleCallWaiter(currentTableNum, 'Pedir a Conta')}
                                  className="w-full min-h-[44px] py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700/80 font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                                >
                                  <Bell className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                                  <span>Pedir a Conta ao Garçom</span>
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      })()}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* VISÃO 2: APP GARÇOM (ATENDIMENTO SALÃO • TOQUE RÁPIDO MIN-H-44PX) */}
        {/* ----------------------------------------------------------------- */}
        {effectiveView === 'garcom' && (
          <div className="space-y-6">
            {/* Banner de Chamados Ativos */}
            {activeWaiterCalls.length > 0 && (
              <div className="p-4 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-rose-200 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <Bell className="w-6 h-6 text-rose-400 shrink-0 animate-bounce" />
                  <div>
                    <h3 className="font-bold text-white text-sm">
                      Chamado de Garçom Ativo!
                    </h3>
                    <p className="text-xs text-rose-300">
                      {activeWaiterCalls.map((t) => `Mesa ${formatTableNumber(t.table_number)}: ${t.call_reason || 'Atendimento'}`).join(' | ')}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
                  {activeWaiterCalls.map((t) => (
                    <button
                      key={t.table_number}
                      onClick={() => handleDismissWaiterCall(t.table_number)}
                      className="min-h-[44px] flex-1 sm:flex-initial px-4 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-600 active:scale-95 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 shadow-md transition-all cursor-pointer"
                    >
                      <Check className="w-4 h-4 stroke-[3]" />
                      <span>Atender Mesa {formatTableNumber(t.table_number)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Grid de Mesas do Salão */}
            <div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <UserCheck className="w-5 h-5 text-amber-400" />
                  Salão - Mapa de Mesas
                </h2>
                <span className="text-xs text-slate-400">
                  {tables.filter((t) => t.status === 'OCUPADA').length} ocupadas &bull;{' '}
                  {tables.filter((t) => t.status === 'AGUARDANDO_CONFIRMACAO').length} aguardando aprovação &bull;{' '}
                  {tables.filter((t) => t.status === 'LIVRE').length} livres
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3.5">
                {tables.map((tab) => {
                  const tableNumClean = formatTableNumber(tab.table_number)
                  const isOcupada = tab.status === 'OCUPADA'
                  const isAguardando = tab.status === 'AGUARDANDO_CONFIRMACAO'
                  const tableItems = tableOrderItems.filter((i) => formatTableNumber(i.table_number) === tableNumClean)
                  const total = tableItems.reduce((acc, curr) => acc + curr.unit_price * curr.qty, 0)

                  return (
                    <div
                      key={tableNumClean}
                      className={`p-4 rounded-2xl border flex flex-col justify-between gap-3 transition-all ${isOcupada
                        ? 'bg-blue-950/20 border-blue-500/40'
                        : isAguardando
                          ? 'bg-amber-950/25 border-amber-500/50 shadow-lg shadow-amber-500/10'
                          : 'bg-slate-900/60 border-slate-800'
                        }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xl font-black text-white tracking-wide">
                            Mesa {tableNumClean}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold truncate max-w-[140px] ${isOcupada
                              ? 'bg-blue-500/20 text-blue-400'
                              : isAguardando
                                ? 'bg-amber-500 text-slate-950 font-extrabold animate-pulse'
                                : 'bg-emerald-500/20 text-emerald-400'
                              }`}
                          >
                            {tab.status}
                          </span>
                        </div>

                        <div className="mt-2 text-xs text-slate-400 space-y-0.5">
                          {tab.opened_by && <div>Aberta por: <strong className="text-white">{tab.opened_by}</strong></div>}
                          <div>Itens: <strong className="text-slate-200">{tableItems.length}</strong></div>
                          <div>Total: <strong className="text-amber-400">R$ {total.toFixed(2)}</strong></div>
                        </div>
                      </div>

                      <div className="space-y-2 pt-2.5 border-t border-slate-800/80">
                        {isAguardando && (
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              onClick={() => handleConfirmTable(tableNumClean)}
                              className="min-h-[44px] px-3 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold transition-all shadow-md active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Check className="w-4 h-4 stroke-[3] shrink-0" />
                              <span>Confirmar</span>
                            </button>
                            <button
                              onClick={() => handleRejectTableTrote(tableNumClean)}
                              className="min-h-[44px] px-3 py-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500 text-rose-300 hover:text-white border border-rose-500/40 text-xs font-bold transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                              title="Recusar solicitação/trote e liberar mesa"
                            >
                              <X className="w-4 h-4 stroke-[3] shrink-0" />
                              <span>Recusar</span>
                            </button>
                          </div>
                        )}

                        {isOcupada && (
                          <button
                            onClick={() => handleRejectTableTrote(tableNumClean)}
                            className="w-full min-h-[44px] py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/25 text-rose-400 border border-rose-500/20 text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                            title="Recusar trote e liberar mesa imediatamente"
                          >
                            <X className="w-3.5 h-3.5 shrink-0" />
                            <span>Recusar Trote / Liberar</span>
                          </button>
                        )}

                        <button
                          onClick={() => {
                            setWaiterOrderForm({ ...waiterOrderForm, table_number: tableNumClean })
                            notify(`Mesa ${tableNumClean} selecionada para lançamento rápido`)
                          }}
                          className="w-full min-h-[44px] py-2 rounded-xl bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-200 text-xs font-semibold transition-all cursor-pointer"
                        >
                          Lançar Pedido
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Lançamento Rápido do Garçom */}
            <div className="p-4 sm:p-5 rounded-2xl bg-slate-900/80 border border-slate-800 grid grid-cols-1 md:grid-cols-4 gap-3.5 items-end">
              <div>
                <label className="text-xs text-slate-400 block mb-1">Mesa</label>
                <select
                  value={formatTableNumber(waiterOrderForm.table_number)}
                  onChange={(e) => setWaiterOrderForm({ ...waiterOrderForm, table_number: formatTableNumber(e.target.value) })}
                  className="w-full min-h-[44px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                >
                  {tables.map((t) => {
                    const num = formatTableNumber(t.table_number)
                    return (
                      <option key={num} value={num}>
                        Mesa {num} ({t.status})
                      </option>
                    )
                  })}
                </select>
              </div>

              <div>
                <label className="text-xs text-slate-400 block mb-1">Produto</label>
                <select
                  value={waiterOrderForm.product_id}
                  onChange={(e) => setWaiterOrderForm({ ...waiterOrderForm, product_id: e.target.value })}
                  className="w-full min-h-[44px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="">Selecione um produto...</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} - R$ {p.price.toFixed(2)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs text-slate-400 block mb-1">Observações / Ponto</label>
                <input
                  type="text"
                  placeholder="Ex: Ao ponto, sem cebola"
                  value={waiterOrderForm.notes}
                  onChange={(e) => setWaiterOrderForm({ ...waiterOrderForm, notes: e.target.value })}
                  className="w-full min-h-[44px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>

              <button
                onClick={() => {
                  const prod = products.find((p) => p.id === waiterOrderForm.product_id)
                  if (!prod) {
                    notify('Selecione um produto primeiro!')
                    return
                  }
                  handleAddTableOrder(
                    prod,
                    waiterOrderForm.meat_point,
                    waiterOrderForm.notes,
                    1,
                    'GARCOM',
                    formatTableNumber(waiterOrderForm.table_number)
                  )
                  setWaiterOrderForm({ ...waiterOrderForm, notes: '' })
                }}
                className="w-full min-h-[44px] py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-95 text-slate-950 font-extrabold text-xs uppercase transition-all cursor-pointer"
              >
                Enviar p/ Cozinha/Bar
              </button>
            </div>

            {/* Itens Prontos para Entrega no Salão */}
            <div className="p-4 sm:p-5 rounded-2xl bg-slate-900/80 border border-slate-800">
              <h3 className="text-base font-bold text-white mb-3 flex items-center gap-2">
                <CheckCircle className="w-5 h-5 text-emerald-400" />
                Prontos para Entregar na Mesa ({tableOrderItems.filter((i) => i.status === 'PRONTO').length})
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {tableOrderItems
                  .filter((i) => i.status === 'PRONTO')
                  .map((item) => (
                    <div
                      key={item.id}
                      className="p-3.5 rounded-xl bg-emerald-950/20 border border-emerald-500/30 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-white text-sm">
                          Mesa {formatTableNumber(item.table_number)} &bull; {item.qty}x {item.product_name}
                        </div>
                        <div className="text-xs text-emerald-300 truncate">
                          {item.meat_point ? `Ponto: ${item.meat_point}` : ''} {item.notes ? `(${item.notes})` : ''}
                        </div>
                      </div>
                      <button
                        onClick={() => handleUpdateItemStatus(item.id, 'ENTREGUE')}
                        className="min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 shrink-0 shadow-md transition-all cursor-pointer"
                      >
                        <Check className="w-4 h-4 stroke-[3]" />
                        <span>Entregue</span>
                      </button>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* VISÃO 3: COZINHA KDS (KITCHEN DISPLAY SYSTEM)                     */}
        {/* ----------------------------------------------------------------- */}
        {effectiveView === 'kds' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div className="flex items-center gap-3">
                <ChefHat className="w-6 h-6 text-amber-400" />
                <div>
                  <h2 className="text-lg font-bold text-white">
                    Fila de Preparo &bull; KDS Realtime
                  </h2>
                  <p className="text-xs text-slate-400">
                    Sincronização imediata com comandas de mesas e pedidos de delivery
                  </p>
                </div>
              </div>

              {/* Filtro de Estação (COZINHA vs BAR) */}
              <div className="flex items-center gap-2 bg-slate-900 p-1.5 rounded-xl border border-slate-800">
                {['TODOS', 'COZINHA', 'BAR'].map((st) => (
                  <button
                    key={st}
                    onClick={() => setKdsStation(st)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${(kdsStation || 'TODOS').toUpperCase() === st.toUpperCase()
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                      }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {/* Fila de Comandas */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {tableOrderItems
                .filter((item) => {
                  const statusNormalized = String(item.status || '').toUpperCase()
                  const isPendingOrPreparing =
                    statusNormalized === 'PENDENTE' || statusNormalized === 'PREPARANDO'

                  const itemStation = (item.station || 'COZINHA').toUpperCase()
                  const stationFilter = (kdsStation || 'TODOS').toUpperCase()
                  const matchesStation =
                    stationFilter === 'TODOS' || itemStation === stationFilter

                  return isPendingOrPreparing && matchesStation
                })
                .map((item) => {
                  const itemStation = (item.station || 'COZINHA').toUpperCase()
                  const isPreparing = String(item.status || '').toUpperCase() === 'PREPARANDO'

                  return (
                    <div
                      key={item.id}
                      className={`p-4 rounded-2xl border flex flex-col justify-between gap-4 transition-all ${isPreparing
                        ? 'bg-blue-950/20 border-blue-500/50'
                        : 'bg-slate-900/90 border-amber-500/30'
                        }`}
                    >
                      <div>
                        <div className="flex items-center justify-between">
                          <span className="text-base font-black text-amber-400">
                            MESA {formatTableNumber(item.table_number)}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${itemStation === 'COZINHA'
                              ? 'bg-orange-500/20 text-orange-400'
                              : 'bg-cyan-500/20 text-cyan-400'
                              }`}
                          >
                            {itemStation}
                          </span>
                        </div>

                        <div className="mt-2">
                          <h4 className="text-lg font-bold text-white">
                            {item.qty}x {item.product_name}
                          </h4>
                          {item.meat_point && (
                            <div className="mt-1 px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 text-xs font-semibold inline-block">
                              🥩 Ponto: {item.meat_point}
                            </div>
                          )}
                          {item.notes && (
                            <div className="mt-1.5 text-xs text-amber-300 bg-amber-500/10 p-2 rounded-lg border border-amber-500/20">
                              Obs: {item.notes}
                            </div>
                          )}
                        </div>

                        <div className="mt-3 flex items-center gap-2 text-[11px] text-slate-400">
                          <Clock className="w-3.5 h-3.5 text-slate-500" />
                          <span>Solicitado por: {item.guest_name}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-3 border-t border-slate-800">
                        {item.status === 'PENDENTE' ? (
                          <button
                            onClick={() => handleUpdateItemStatus(item.id, 'PREPARANDO')}
                            className="w-full py-2 rounded-xl bg-blue-500 hover:bg-blue-400 text-slate-950 font-bold text-xs"
                          >
                            Iniciar Preparo
                          </button>
                        ) : (
                          <button
                            onClick={() => handleUpdateItemStatus(item.id, 'PRONTO')}
                            className="w-full py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs"
                          >
                            Finalizar (Pronto!)
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
            </div>

            {/* Pedidos de Delivery na Cozinha */}
            <div className="pt-6 border-t border-slate-800">
              <h3 className="text-base font-bold text-white mb-4 flex items-center gap-2">
                <Truck className="w-5 h-5 text-amber-400" />
                Deliveries em Preparo ({deliveries.filter((d) => d.status === 'EM_PREPARO').length})
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {deliveries
                  .filter((d) => d.status === 'EM_PREPARO')
                  .map((del) => (
                    <div
                      key={del.id}
                      className="p-4 rounded-2xl bg-slate-900/80 border border-slate-800 flex flex-col justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-white">
                            Cliente: {del.customer_name}
                          </span>
                          <span className="text-xs text-slate-400 font-mono">
                            R$ {Number(del.total || 0).toFixed(2)}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-1">
                          {del.neighborhood || 'Centro'} &bull; {del.address || 'Retirada'}
                        </div>
                        <p className="text-xs text-amber-300 mt-2 bg-slate-950/60 p-2.5 rounded-lg border border-slate-800/80">
                          {del.items_summary}
                        </p>
                      </div>

                      <div className="flex flex-col sm:flex-row gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setMotoboyModal({
                              isOpen: true,
                              delivery: del,
                              phoneOverride: null,
                            })
                          }
                          className="min-h-[44px] flex-1 py-2 px-3 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                        >
                          <MessageCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span>Chamar Motoqueiro no Zap</span>
                        </button>
                        <button
                          onClick={() => handleUpdateDeliveryStatus(del.id, 'SAIU_ENTREGA')}
                          className="min-h-[44px] flex-1 py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer"
                        >
                          Pronto &bull; Marcar Saiu para Entrega
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        )}

        {/* ----------------------------------------------------------------- */}
        {/* VISÃO 4: CAIXA & GESTÃO (AUTO-GESTÃO LOJA / TAXAS / CAIXA / QR)    */}
        {/* ----------------------------------------------------------------- */}
        {effectiveView === 'gestao' && (
          <div className="space-y-6">
            {/* Barra de Sub-Abas: Gestão da Loja vs Caixa & Despacho */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 rounded-2xl bg-slate-900/90 border border-slate-800">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setGestaoSubTab('gestao')}
                  className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${gestaoSubTab === 'gestao'
                    ? 'bg-amber-500 text-slate-950 shadow-md'
                    : 'bg-slate-950 text-slate-300 border border-slate-800 hover:border-slate-700'
                    }`}
                >
                  <Settings className="w-4 h-4" />
                  <span>Gestão (Loja, Pix & Taxas)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setGestaoSubTab('caixa')}
                  className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${gestaoSubTab === 'caixa'
                    ? 'bg-amber-500 text-slate-950 shadow-md'
                    : 'bg-slate-950 text-slate-300 border border-slate-800 hover:border-slate-700'
                    }`}
                >
                  <DollarSign className="w-4 h-4" />
                  <span>Caixa & Despacho Delivery</span>
                </button>

                <button
                  type="button"
                  onClick={() => setGestaoSubTab('todos')}
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${gestaoSubTab === 'todos'
                    ? 'bg-slate-800 text-amber-400 border border-amber-500/40'
                    : 'text-slate-400 hover:text-white'
                    }`}
                >
                  <LayoutDashboard className="w-3.5 h-3.5" />
                  <span>Visão Completa</span>
                </button>
              </div>

              <div className="flex items-center gap-3 text-xs">
                <span
                  className={`px-3 py-1 rounded-full font-bold border ${store.is_open
                    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                    : 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                    }`}
                >
                  {store.is_open ? '🟢 Aberta para Pedidos' : '🔴 Fechada no Momento'}
                </span>
                <span className="hidden lg:inline text-[11px] text-slate-500 font-mono truncate max-w-[220px]">
                  {supabaseUrl}
                </span>
              </div>
            </div>

            {/* =============================================================== */}
            {/* ABA GESTÃO: AUTO-GESTÃO REAL DO COMERCIANTE (TABELA STORES)     */}
            {/* =============================================================== */}
            {(gestaoSubTab === 'gestao' || gestaoSubTab === 'todos') && (
              <div className="space-y-6">
                {/* 1. Configurações da Loja & Pagamentos */}
                <form
                  onSubmit={handleSaveStoreSettings}
                  className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
                    <div>
                      <h3 className="font-bold text-white text-base flex items-center gap-2">
                        <Settings className="w-5 h-5 text-amber-400" />
                        Configurações da Loja & Pagamentos (Tabela stores)
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Edite e salve diretamente no Supabase o status de funcionamento, sua chave Pix oficial e o WhatsApp do motoqueiro fixo.
                      </p>
                    </div>
                    <button
                      type="submit"
                      disabled={isSavingStoreSettings}
                      className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-2 self-start sm:self-auto shadow-md transition-all disabled:opacity-50 cursor-pointer"
                    >
                      <Save className="w-4 h-4" />
                      <span>{isSavingStoreSettings ? 'Salvando no Supabase...' : 'Salvar Configurações'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {/* Campo 1: Status da Loja (is_open) */}
                    <div className="p-4 rounded-2xl bg-slate-950/90 border border-slate-800 flex flex-col justify-between gap-3">
                      <div>
                        <span className="text-xs font-semibold text-slate-400 block">
                          Status da Loja (is_open)
                        </span>
                        <div
                          className={`text-base font-extrabold mt-1 ${store.is_open ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                        >
                          {store.is_open ? 'Aberta para Pedidos' : 'Fechada no Momento'}
                        </div>
                        <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                          Quando fechada, exibe aviso claro ao cliente e bloqueia novos pedidos de Delivery.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={handleToggleStoreOpen}
                        className={`w-full py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${store.is_open
                          ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30'
                          : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/30'
                          }`}
                      >
                        <Power className="w-4 h-4" />
                        <span>{store.is_open ? 'Fechar Loja Agora' : 'Abrir Loja para Pedidos'}</span>
                      </button>
                    </div>

                    {/* Campo 2: Chave Pix Oficial (pix_key) */}
                    <div className="p-4 rounded-2xl bg-slate-950/90 border border-slate-800 flex flex-col justify-between gap-3">
                      <div className="space-y-2">
                        <label className="text-xs font-semibold text-slate-300 flex items-center justify-between">
                          <span>Chave Pix Oficial (pix_key)</span>
                          <span className="text-[10px] text-amber-400 font-mono">BR Code EMV</span>
                        </label>
                        <input
                          type="text"
                          value={
                            settingsDraft.pix_key !== null
                              ? settingsDraft.pix_key
                              : store.pix_key || ''
                          }
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({ ...prev, pix_key: e.target.value }))
                          }
                          placeholder="Celular, CNPJ, CPF, E-mail ou Aleatória"
                          className="w-full bg-slate-900 border border-slate-700 focus:border-amber-500 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none"
                        />
                        <p className="text-[11px] text-slate-500 leading-relaxed">
                          Ativa no Pix Copia e Cola e QR Code:{' '}
                          <strong className="text-amber-400 font-mono">
                            {(settingsDraft.pix_key !== null ? settingsDraft.pix_key : store.pix_key) ||
                              '73999999999 (Fallback)'}
                          </strong>
                        </p>
                      </div>
                    </div>

                    {/* Campo 3: WhatsApp do Motoqueiro Fixo (motoboy_whatsapp) */}
                    <div className="p-4 rounded-2xl bg-slate-950/90 border border-slate-800 flex flex-col justify-between gap-3">
                      <div className="space-y-2">
                        <label className="text-xs font-semibold text-slate-300 flex items-center justify-between">
                          <span className="flex items-center gap-1.5">
                            <MessageCircle className="w-3.5 h-3.5 text-emerald-400" />
                            <span>WhatsApp do Motoqueiro Fixo</span>
                          </span>
                        </label>
                        <input
                          type="text"
                          value={
                            settingsDraft.motoboy_whatsapp !== null
                              ? settingsDraft.motoboy_whatsapp
                              : store.motoboy_whatsapp || ''
                          }
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              motoboy_whatsapp: e.target.value,
                            }))
                          }
                          placeholder="Ex: (73) 99988-7766"
                          className="w-full bg-slate-900 border border-slate-700 focus:border-emerald-500 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none"
                        />
                        {(() => {
                          const previewDigits = formatWhatsAppPhoneBr(
                            settingsDraft.motoboy_whatsapp !== null
                              ? settingsDraft.motoboy_whatsapp
                              : store.motoboy_whatsapp
                          )
                          return (
                            <p className="text-[11px] text-slate-500 leading-relaxed truncate">
                              {previewDigits ? (
                                <>
                                  Destino:{' '}
                                  <strong className="text-emerald-400 font-mono">
                                    https://wa.me/{previewDigits}
                                  </strong>
                                </>
                              ) : (
                                'Quando preenchido, abre https://wa.me/55... direto no chat do motoqueiro.'
                              )}
                            </p>
                          )
                        })()}
                      </div>
                    </div>
                  </div>
                </form>

                {/* 2. Editor de Taxas de Entrega por Bairro (delivery_zones) */}
                <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
                    <div>
                      <h3 className="font-bold text-white text-base flex items-center gap-2">
                        <MapPin className="w-5 h-5 text-amber-400" />
                        Editor de Taxas de Entrega por Bairro (delivery_zones)
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Altere o valor da taxa (R$) de cada bairro e salve na tabela stores. O novo valor reflete imediatamente no checkout do Delivery.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleAddDeliveryZone}
                        className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5 text-amber-400" />
                        <span>Novo Bairro</span>
                      </button>

                      {zonesDraft !== null && (
                        <button
                          type="button"
                          onClick={() => setZonesDraft(null)}
                          className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-rose-300 text-xs font-semibold transition-all cursor-pointer"
                        >
                          Descartar
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handleSaveDeliveryZones}
                        disabled={isSavingZones}
                        className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-md transition-all disabled:opacity-50 cursor-pointer"
                      >
                        <Save className="w-4 h-4" />
                        <span>{isSavingZones ? 'Salvando...' : 'Salvar Taxas no Supabase'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {displayedZonesForEditor.map((zone) => (
                      <div
                        key={zone.id}
                        className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center"
                      >
                        <div className="sm:col-span-6">
                          <label className="text-[10px] uppercase tracking-wider text-slate-500 block mb-1">
                            Bairro / Localidade
                          </label>
                          <input
                            type="text"
                            value={zone.name}
                            onChange={(e) => handleZoneFieldChange(zone.id, 'name', e.target.value)}
                            className="w-full bg-slate-900 border border-slate-800 focus:border-amber-500 rounded-lg px-3 py-1.5 text-xs text-white font-semibold outline-none"
                          />
                        </div>

                        <div className="sm:col-span-3">
                          <label className="text-[10px] uppercase tracking-wider text-slate-500 block mb-1">
                            Tempo Estimado
                          </label>
                          <input
                            type="text"
                            value={zone.eta || ''}
                            onChange={(e) => handleZoneFieldChange(zone.id, 'eta', e.target.value)}
                            placeholder="25-35 min"
                            className="w-full bg-slate-900 border border-slate-800 focus:border-amber-500 rounded-lg px-3 py-1.5 text-xs text-slate-300 outline-none"
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="text-[10px] uppercase tracking-wider text-amber-400 font-bold block mb-1">
                            Taxa (R$)
                          </label>
                          <input
                            type="number"
                            step="0.50"
                            min="0"
                            value={zone.fee}
                            onChange={(e) => handleZoneFieldChange(zone.id, 'fee', e.target.value)}
                            className="w-full bg-slate-900 border border-amber-500/40 focus:border-amber-400 rounded-lg px-3 py-1.5 text-xs text-amber-300 font-bold font-mono outline-none"
                          />
                        </div>

                        <div className="sm:col-span-1 flex sm:justify-end pt-2 sm:pt-4">
                          <button
                            type="button"
                            onClick={() => handleRemoveDeliveryZone(zone.id)}
                            className="p-2 rounded-lg bg-slate-900 hover:bg-rose-500/20 text-slate-500 hover:text-rose-400 border border-slate-800 transition-all cursor-pointer"
                            title="Remover bairro"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 3. Gestão de Ingredientes em Falta (Gera aviso vermelho) */}
                <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-bold text-white text-base flex items-center gap-2">
                        <AlertTriangle className="w-5 h-5 text-rose-400" />
                        Ingredientes em Falta (Gera Aviso Vermelho no Cardápio)
                      </h3>
                      <p className="text-xs text-slate-400">
                        Qualquer ingrediente listado aqui desativa ou alerta os produtos correspondentes instantaneamente.
                      </p>
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Nome do ingrediente em falta (ex: Bacon Crocante, Pão Australiano)"
                      value={newMissingInput}
                      onChange={(e) => setNewMissingInput(e.target.value)}
                      className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-4 py-2 text-xs text-white focus:border-amber-500 outline-none"
                    />
                    <button
                      onClick={handleAddMissingIngredient}
                      className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-600 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-4 h-4 stroke-[3]" />
                      Adicionar Falta
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-2">
                    {missingIngredients.length === 0 ? (
                      <span className="text-xs text-slate-500">Nenhum ingrediente em falta registrado.</span>
                    ) : (
                      missingIngredients.map((ing) => (
                        <div
                          key={ing}
                          className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/40 text-xs font-semibold"
                        >
                          <span>{ing}</span>
                          <button
                            onClick={() => handleRemoveMissingIngredient(ing)}
                            className="text-rose-400 hover:text-white cursor-pointer"
                            title="Remover falta e reestabelecer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* =============================================================== */}
            {/* ABA CAIXA & DESPACHO: MESAS, DELIVERIES (ZAP MOTOQUEIRO) & LOGS */}
            {/* =============================================================== */}
            {(gestaoSubTab === 'caixa' || gestaoSubTab === 'todos') && (
              <div className="space-y-6">
                {/* Despacho de Deliveries & Botão Chamar Motoqueiro no Zap */}
                <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-white text-base flex items-center gap-2">
                        <Bike className="w-5 h-5 text-amber-400" />
                        Pedidos Delivery & Despacho de Motoqueiro ({deliveries.length})
                      </h3>
                      <p className="text-xs text-slate-400">
                        {store.motoboy_whatsapp ? (
                          <>
                            Motoqueiro fixo configurado:{' '}
                            <strong className="text-emerald-400 font-mono">
                              https://wa.me/{formatWhatsAppPhoneBr(store.motoboy_whatsapp)}
                            </strong>
                          </>
                        ) : (
                          'Configure o WhatsApp do Motoqueiro Fixo na aba Gestão para abrir direto na conversa dele.'
                        )}
                      </p>
                    </div>
                  </div>

                  {deliveries.length === 0 ? (
                    <div className="text-xs text-slate-500 py-4">
                      Nenhum pedido de delivery registrado no momento.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {deliveries.map((del) => (
                        <div
                          key={del.id}
                          className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 flex flex-col justify-between gap-3"
                        >
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-white text-sm">
                                {del.customer_name}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold ${del.status === 'ENTREGUE'
                                  ? 'bg-emerald-500/20 text-emerald-400'
                                  : del.status === 'SAIU_ENTREGA'
                                    ? 'bg-blue-500/20 text-blue-400'
                                    : 'bg-amber-500/20 text-amber-400'
                                  }`}
                              >
                                {del.status}
                              </span>
                            </div>

                            <div className="text-xs text-slate-400 space-y-0.5">
                              <div>
                                <strong className="text-slate-300">Bairro:</strong> {del.neighborhood || 'Centro'} &bull;{' '}
                                <strong className="text-slate-300">Taxa:</strong> R$ {Number(del.delivery_fee || 0).toFixed(2)}
                              </div>
                              <div>
                                <strong className="text-slate-300">Endereço:</strong> {del.address || 'Retirada'}
                                {del.reference_point ? ` (${del.reference_point})` : ''}
                              </div>
                              <div>
                                <strong className="text-slate-300">Pagamento:</strong> {del.payment_method}{' '}
                                {del.paid ? '• ✅ PAGO' : '• ⚠️ COBRAR'}
                                {del.change_for ? ` (Troco p/ R$ ${del.change_for})` : ''}
                              </div>
                            </div>

                            <p className="text-xs text-amber-300 bg-slate-900 p-2.5 rounded-lg border border-slate-800">
                              {del.items_summary}
                            </p>
                          </div>

                          <div className="space-y-2 pt-2 border-t border-slate-800/80">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-slate-400">Valor Total:</span>
                              <span className="text-base font-extrabold text-amber-400">
                                R$ {Number(del.total || 0).toFixed(2)}
                              </span>
                            </div>

                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setMotoboyModal({
                                    isOpen: true,
                                    delivery: del,
                                    phoneOverride: null,
                                  })
                                }
                                className="min-h-[44px] flex-1 py-2 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 shadow transition-all cursor-pointer"
                              >
                                <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>Chamar Motoqueiro no Zap</span>
                              </button>

                              {del.status === 'EM_PREPARO' && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateDeliveryStatus(del.id, 'SAIU_ENTREGA')}
                                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 border border-amber-500/40 font-bold text-xs transition-all cursor-pointer"
                                >
                                  Saiu p/ Entrega
                                </button>
                              )}

                              {del.status === 'SAIU_ENTREGA' && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateDeliveryStatus(del.id, 'ENTREGUE')}
                                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-blue-500/20 hover:bg-blue-500 text-blue-300 hover:text-slate-950 border border-blue-500/40 font-bold text-xs transition-all cursor-pointer"
                                >
                                  Concluir
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Fechamento de Mesas do Salão */}
                <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-4">
                  <h3 className="font-bold text-white text-base flex items-center gap-2">
                    <DollarSign className="w-5 h-5 text-emerald-400" />
                    Fechamento de Conta de Mesas
                  </h3>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {tables
                      .filter((t) => t.status === 'OCUPADA')
                      .map((t) => {
                        const tableNumClean = formatTableNumber(t.table_number)
                        const items = tableOrderItems.filter(
                          (i) => formatTableNumber(i.table_number) === tableNumClean && !i.paid
                        )
                        const total = items.reduce((acc, curr) => acc + curr.unit_price * curr.qty, 0)

                        return (
                          <div
                            key={tableNumClean}
                            className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-bold text-white">Mesa {tableNumClean}</span>
                              <span className="text-base font-extrabold text-amber-400">
                                R$ {total.toFixed(2)}
                              </span>
                            </div>

                            <div className="text-xs text-slate-400 space-y-1">
                              {items.map((i) => (
                                <div key={i.id} className="flex justify-between">
                                  <span>
                                    {i.qty}x {i.product_name}
                                  </span>
                                  <span>R$ {(i.unit_price * i.qty).toFixed(2)}</span>
                                </div>
                              ))}
                            </div>

                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setCloseTableModal({
                                    isOpen: true,
                                    tableNumber: tableNumClean,
                                    paymentMethod: 'PIX',
                                  })
                                }
                                className="min-h-[44px] flex-1 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs uppercase transition-all shadow cursor-pointer"
                              >
                                Receber & Liberar
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setPixModal({
                                    isOpen: true,
                                    title: `Cobrança PIX • Mesa ${tableNumClean}`,
                                    amount: total,
                                    tableNumber: tableNumClean,
                                    txid: `MESA${tableNumClean}`,
                                    isDelivery: false,
                                    guestName: '',
                                  })
                                }}
                                className="min-h-[44px] px-3 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500 text-amber-400 hover:text-slate-950 border border-amber-500/40 text-xs font-bold transition-all flex items-center justify-center gap-1 cursor-pointer"
                                title="Gerar QR Code Pix para cobrança no caixa"
                              >
                                <QrCode className="w-3.5 h-3.5" />
                                <span>PIX</span>
                              </button>
                              <button
                                onClick={() => handleRejectTableTrote(tableNumClean)}
                                className="min-h-[44px] px-3 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500 text-rose-400 hover:text-white border border-rose-500/40 text-xs font-bold transition-all flex items-center justify-center gap-1 cursor-pointer"
                                title="Recusar trote / Cancelar sem cobrar"
                              >
                                <X className="w-3.5 h-3.5 stroke-[2.5]" />
                                Trote
                              </button>
                            </div>
                          </div>
                        )
                      })}
                  </div>
                </div>

                {/* Histórico & Auditoria */}
                <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-4">
                  <h3 className="font-bold text-white text-base">
                    Histórico & Auditoria de Fechamentos (Snapshot p/ Reabertura)
                  </h3>

                  <div className="space-y-2">
                    {historyLogs.length === 0 ? (
                      <div className="text-xs text-slate-500 py-4">Nenhum registro histórico ainda.</div>
                    ) : (
                      historyLogs.map((log) => (
                        <div
                          key={log.id}
                          className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 text-xs flex items-center justify-between gap-4"
                        >
                          <div>
                            <div className="font-semibold text-white">{log.summary}</div>
                            <div className="text-[11px] text-slate-500">
                              {new Date(log.created_at).toLocaleString()} &bull; Operador: {log.operator}
                            </div>
                          </div>

                          {log.can_reopen && (
                            <button
                              onClick={() => handleReopenTableFromHistory(log)}
                              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-400 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Reabrir Mesa
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Gerador de Plaquinhas QR Code das Mesas (Visível em Gestão e Visão Completa) */}
            {(gestaoSubTab === 'gestao' || gestaoSubTab === 'todos') && (
              <div className="pa-print-area p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
                  <div>
                    <h3 className="font-bold text-white text-base flex items-center gap-2">
                      <QrCode className="w-5 h-5 text-amber-400" />
                      Gerador de Plaquinhas QR Code das Mesas (Displays de Salão)
                    </h3>
                    <p className="text-xs text-slate-400">
                      QR Codes reais apontando para o link direto de cada mesa ({typeof window !== 'undefined' ? window.location.origin : ''}/?mesa=XX). Copie o link ou imprima para colocar nos displays de acrílico.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-400 border border-amber-500/30 text-xs font-bold flex items-center gap-2 self-start sm:self-auto transition-all shadow-sm cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Imprimir Plaquinhas</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4 print:grid-cols-3 print:gap-6">
                  {tables.map((t) => {
                    const numClean = formatTableNumber(t.table_number)
                    const tableUrl = `${typeof window !== 'undefined' ? window.location.origin : ''}/?mesa=${numClean}`
                    return (
                      <div key={numClean} className="pa-plaque flex flex-col gap-2">
                        {/* Moldura de impressão profissional (display de acrílico) */}
                        <div
                          className="relative rounded-[22px] p-[3px] shadow-xl"
                          style={{ backgroundImage: `linear-gradient(135deg, ${BRAND.brasa}, ${BRAND.ambar})` }}
                        >
                          <div className="rounded-[19px] bg-white px-4 pt-4 pb-3.5 flex flex-col items-center text-center gap-3">
                            {/* Logotipo Oficial */}
                            <PedeAquiLogo size={30} theme="light" city={store.city || 'Itororó-BA'} />

                            {/* Estabelecimento */}
                            <span
                              className="text-[11px] font-bold uppercase tracking-wider truncate max-w-[190px]"
                              style={{ color: '#57534E' }}
                            >
                              {store.name || 'Point da Praça'}
                            </span>

                            {/* QR Code SVG Real escaneável com celular */}
                            <div
                              className="p-2.5 rounded-2xl bg-white"
                              style={{ border: '2px dashed rgba(255,90,31,0.45)' }}
                            >
                              <QRCodeSVG
                                value={tableUrl}
                                size={136}
                                level="M"
                                includeMargin={false}
                                fgColor={BRAND.noite}
                              />
                            </div>

                            {/* Número da mesa em destaque */}
                            <div
                              className="w-full py-1.5 rounded-xl text-white font-black tracking-[0.18em] text-sm"
                              style={{ backgroundImage: `linear-gradient(90deg, ${BRAND.brasa}, ${BRAND.ambar})` }}
                            >
                              MESA {numClean}
                            </div>

                            {/* Chamada oficial */}
                            <p className="text-[12px] font-extrabold leading-tight" style={{ color: BRAND.grafite }}>
                              📱 Aponte a câmera do celular para pedir
                            </p>
                            <p className="text-[9.5px] font-medium -mt-2" style={{ color: '#A8A29E' }}>
                              Cardápio • Comanda • Pix na mesa
                            </p>
                          </div>
                        </div>

                        {/* Ações: Copiar Link e Abrir Link (não saem na impressão) */}
                        <div className="w-full flex items-center gap-1.5 print:hidden">
                          <button
                            type="button"
                            onClick={() => {
                              if (typeof navigator !== 'undefined' && navigator.clipboard) {
                                navigator.clipboard.writeText(tableUrl)
                                notify(`📋 Link da Mesa ${numClean} copiado!`)
                              }
                            }}
                            className="flex-1 py-1.5 px-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/60 text-[11px] font-semibold text-slate-300 hover:text-white flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                            title="Copiar link direto da mesa para compartilhar ou testar"
                          >
                            <Copy className="w-3.5 h-3.5 text-amber-400" />
                            <span>Copiar Link</span>
                          </button>
                          <a
                            href={tableUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700/60 text-slate-300 hover:text-white transition-all cursor-pointer"
                            title="Abrir mesa em nova aba"
                          >
                            <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                          </a>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* ===================================================================== */}
      {/* BARRA INFERIOR FIXA NO CELULAR DO CLIENTE (SACOLA / COMANDA MOBILE)   */}
      {/* ===================================================================== */}
      {effectiveView === 'cliente' &&
        (() => {
          const cartCount = cart.reduce((acc, i) => acc + i.qty, 0)
          const cartSubtotal = cart.reduce((acc, i) => acc + i.subtotal, 0)
          const deliveryBarTotal = cartCount > 0 ? cartSubtotal + currentDeliveryFee : 0

          const currentTableNum = formatTableNumber(clientSelectedTable)
          const mesaActiveItems = tableOrderItems.filter(
            (i) => formatTableNumber(i.table_number) === currentTableNum && !i.paid
          )
          const mesaCount = mesaActiveItems.reduce((acc, i) => acc + i.qty, 0)
          const mesaTotal = mesaActiveItems.reduce((acc, i) => acc + i.unit_price * i.qty, 0)

          return (
            <div className="fixed bottom-0 inset-x-0 z-30 lg:hidden bg-slate-950/95 backdrop-blur-md border-t border-slate-800 px-3.5 py-2.5 shadow-[0_-8px_30px_rgba(0,0,0,0.65)]">
              <div className="max-w-lg mx-auto">
                {clientSubMode === 'delivery' ? (
                  <button
                    type="button"
                    onClick={() => setShowMobileBagSheet(true)}
                    className="w-full min-h-[48px] px-4 py-2.5 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 active:scale-[0.99] text-slate-950 font-extrabold text-xs sm:text-sm flex items-center justify-between gap-3 shadow-lg transition-all cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <ShoppingBag className="w-4 h-4 shrink-0 stroke-[2.5]" />
                      <span className="px-2 py-0.5 rounded-lg bg-slate-950/20 text-slate-950 font-black text-xs shrink-0">
                        {cartCount} {cartCount === 1 ? 'item' : 'itens'}
                      </span>
                    </div>
                    <span className="font-black text-xs sm:text-sm shrink-0">
                      Ver Sacola &bull; R$ {deliveryBarTotal.toFixed(2).replace('.', ',')}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowMobileBagSheet(true)}
                    className="w-full min-h-[48px] px-4 py-2.5 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 active:scale-[0.99] text-slate-950 font-extrabold text-xs sm:text-sm flex items-center justify-between gap-3 shadow-lg transition-all cursor-pointer"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="px-2 py-0.5 rounded-lg bg-slate-950/20 text-slate-950 font-black text-xs shrink-0">
                        Mesa {currentTableNum} ({mesaCount})
                      </span>
                    </div>
                    <span className="font-black text-sm shrink-0">
                      Ver Minha Comanda &bull; R$ {mesaTotal.toFixed(2).replace('.', ',')}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )
        })()}

      {/* ===================================================================== */}
      {/* BOTTOM-SHEET MOBILE DA SACOLA / COMANDA DO CLIENTE                    */}
      {/* ===================================================================== */}
      {showMobileBagSheet && effectiveView === 'cliente' && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/85 backdrop-blur-sm">
          <div className="bg-slate-900 border-t sm:border border-slate-800 rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 space-y-4 shadow-2xl relative max-h-[90vh] overflow-y-auto">
            <div className="w-12 h-1.5 bg-slate-700 rounded-full mx-auto sm:hidden" />

            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="font-extrabold text-white text-base flex items-center gap-2">
                {clientSubMode === 'delivery' ? (
                  <>
                    <ShoppingBag className="w-5 h-5 text-amber-400" />
                    <span>Sua Sacola Delivery ({cart.reduce((s, i) => s + i.qty, 0)})</span>
                  </>
                ) : (
                  <>
                    <QrCode className="w-5 h-5 text-amber-400" />
                    <span>Minha Comanda &bull; Mesa {formatTableNumber(clientSelectedTable)}</span>
                  </>
                )}
              </h3>
              <button
                type="button"
                onClick={() => setShowMobileBagSheet(false)}
                className="w-9 h-9 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {clientSubMode === 'delivery' ? (
              <div className="space-y-4">
                {cart.length === 0 ? (
                  <div className="py-8 text-center text-slate-400 text-xs">
                    <ShoppingBag className="w-8 h-8 mx-auto mb-2 opacity-30" />
                    Sua sacola está vazia. Toque nos itens do cardápio para adicionar!
                  </div>
                ) : (
                  <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                    {cart.map((item, idx) => (
                      <div
                        key={item.id}
                        className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 text-xs flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-white truncate">
                            {item.qty}x {item.product.name}
                          </div>
                          {item.meat_point && (
                            <div className="text-[11px] text-amber-400">Ponto: {item.meat_point}</div>
                          )}
                          {item.notes && (
                            <div className="text-[11px] text-slate-400 truncate">Obs: {item.notes}</div>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-bold text-slate-200">R$ {item.subtotal.toFixed(2)}</span>
                          <button
                            type="button"
                            onClick={() => setCart((prev) => prev.filter((_, i) => i !== idx))}
                            className="p-1.5 text-slate-400 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <form onSubmit={handleCheckoutDelivery} className="space-y-3 pt-2 border-t border-slate-800">
                  {!store.is_open && (
                    <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>Loja fechada no momento. Novos pedidos bloqueados.</span>
                    </div>
                  )}

                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Seu Nome *</label>
                    <input
                      type="text"
                      required
                      disabled={!store.is_open}
                      value={deliveryForm.name}
                      onChange={(e) => setDeliveryForm({ ...deliveryForm, name: e.target.value })}
                      placeholder="Ex: Gabriel Souza"
                      className="w-full min-h-[42px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-xs text-slate-400 block mb-1">WhatsApp</label>
                      <input
                        type="text"
                        disabled={!store.is_open}
                        value={deliveryForm.phone}
                        onChange={(e) => setDeliveryForm({ ...deliveryForm, phone: e.target.value })}
                        placeholder="(73) 99999-9999"
                        className="w-full min-h-[42px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-400 block mb-1">Tipo</label>
                      <select
                        disabled={!store.is_open}
                        value={deliveryForm.mode}
                        onChange={(e) => setDeliveryForm({ ...deliveryForm, mode: e.target.value })}
                        className="w-full min-h-[42px] bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                      >
                        <option value="ENTREGA">Entrega em Casa</option>
                        <option value="RETIRADA">Retirada no Balcão</option>
                      </select>
                    </div>
                  </div>

                  {deliveryForm.mode === 'ENTREGA' && (
                    <>
                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Bairro / Região *</label>
                        <select
                          disabled={!store.is_open}
                          value={selectedDeliveryZone?.id || ''}
                          onChange={(e) => {
                            const zone = storeDeliveryZones.find((z) => z.id === e.target.value)
                            setDeliveryForm({
                              ...deliveryForm,
                              zone_id: e.target.value,
                              neighborhood: zone?.name || deliveryForm.neighborhood,
                            })
                          }}
                          className="w-full min-h-[42px] bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                        >
                          {storeDeliveryZones.map((zone) => (
                            <option key={zone.id} value={zone.id}>
                              {zone.name} — R$ {Number(zone.fee || 0).toFixed(2)} ({zone.eta || '25-35 min'})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Endereço (Rua e Número) *</label>
                        <input
                          type="text"
                          disabled={!store.is_open}
                          value={deliveryForm.address}
                          onChange={(e) => setDeliveryForm({ ...deliveryForm, address: e.target.value })}
                          placeholder="Ex: Rua Castro Alves, nº 120"
                          className="w-full min-h-[42px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                        />
                      </div>

                      <div>
                        <label className="text-xs text-slate-400 block mb-1">Ponto de Referência</label>
                        <input
                          type="text"
                          disabled={!store.is_open}
                          value={deliveryForm.reference_point}
                          onChange={(e) => setDeliveryForm({ ...deliveryForm, reference_point: e.target.value })}
                          placeholder="Ex: Próximo à Igreja Matriz"
                          className="w-full min-h-[42px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                        />
                      </div>
                    </>
                  )}

                  <div>
                    <label className="text-xs text-slate-400 block mb-1">Forma de Pagamento</label>
                    <select
                      disabled={!store.is_open}
                      value={deliveryForm.payment_method}
                      onChange={(e) => setDeliveryForm({ ...deliveryForm, payment_method: e.target.value })}
                      className="w-full min-h-[42px] bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                    >
                      <option value="PIX_APP">PIX Online (QR Code / Copia e Cola)</option>
                      <option value="CARTAO_ENTREGA">Cartão na Entrega (Maquininha)</option>
                      <option value="DINHEIRO">Dinheiro na Entrega</option>
                    </select>
                  </div>

                  {deliveryForm.payment_method === 'DINHEIRO' && (
                    <div>
                      <label className="text-xs text-slate-400 block mb-1">Troco para quanto? (R$)</label>
                      <input
                        type="text"
                        disabled={!store.is_open}
                        value={deliveryForm.change_for}
                        onChange={(e) => setDeliveryForm({ ...deliveryForm, change_for: e.target.value })}
                        placeholder="Ex: 50,00"
                        className="w-full min-h-[42px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:border-amber-500 outline-none disabled:opacity-60"
                      />
                    </div>
                  )}

                  <div className="pt-2 border-t border-slate-800 space-y-1 text-xs">
                    <div className="flex justify-between text-slate-400">
                      <span>Subtotal:</span>
                      <span>R$ {cart.reduce((sum, item) => sum + item.subtotal, 0).toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span className="truncate pr-2">
                        Taxa ({deliveryForm.mode === 'ENTREGA' ? selectedDeliveryZone?.name || 'Entrega' : 'Retirada'}):
                      </span>
                      <span className="font-semibold text-slate-200 shrink-0">
                        R$ {currentDeliveryFee.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between text-base font-extrabold text-amber-400 pt-1">
                      <span>Total:</span>
                      <span>
                        R$ {(cart.reduce((sum, item) => sum + item.subtotal, 0) + currentDeliveryFee).toFixed(2)}
                      </span>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={cart.length === 0 || !store.is_open}
                    className={`w-full min-h-[48px] py-3 rounded-xl font-extrabold text-xs uppercase tracking-wider transition-all disabled:opacity-50 ${!store.is_open
                      ? 'bg-slate-800 text-rose-300 border border-rose-500/30 cursor-not-allowed'
                      : 'bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 shadow-lg cursor-pointer'
                      }`}
                  >
                    {!store.is_open ? 'Loja Fechada no Momento' : 'Confirmar e Enviar Pedido'}
                  </button>
                </form>
              </div>
            ) : (
              (() => {
                const currentTableNum = formatTableNumber(clientSelectedTable)
                const allMesaItems = tableOrderItems.filter(
                  (i) => formatTableNumber(i.table_number) === currentTableNum
                )
                const openMesaItems = allMesaItems.filter((i) => !i.paid)
                const totalMesa = openMesaItems.reduce((sum, i) => sum + i.unit_price * i.qty, 0)
                const guestClean = (clientGuestName || '').trim().toLowerCase()
                const myItems = guestClean
                  ? openMesaItems.filter((i) => (i.guest_name || '').trim().toLowerCase() === guestClean)
                  : []
                const myTotal = myItems.reduce((sum, i) => sum + i.unit_price * i.qty, 0)

                return (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Status da Mesa:</span>
                      <span
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${selectedTableObj.status === 'OCUPADA'
                          ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                          : selectedTableObj.status === 'AGUARDANDO_CONFIRMACAO'
                            ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30 animate-pulse'
                            : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                          }`}
                      >
                        {selectedTableObj.status}
                      </span>
                    </div>

                    {selectedTableObj.status === 'LIVRE' && (
                      <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2.5">
                        <div className="text-xs text-amber-300 font-medium">
                          Esta mesa está <strong className="text-white">LIVRE</strong>. Solicite a abertura para o garçom liberar seus pedidos.
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRequestOpenTable(clientSelectedTable)}
                          className="w-full min-h-[44px] py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs uppercase shadow cursor-pointer"
                        >
                          Solicitar Abertura da Mesa {currentTableNum}
                        </button>
                      </div>
                    )}

                    {selectedTableObj.status === 'AGUARDANDO_CONFIRMACAO' && (
                      <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-medium flex items-center gap-2.5 animate-pulse">
                        <Clock className="w-4 h-4 shrink-0 text-amber-400" />
                        <span>Abertura solicitada! Aguardando o garçom aprovar...</span>
                      </div>
                    )}

                    <div>
                      <label className="text-xs text-slate-400 block mb-1">Seu Nome na Mesa:</label>
                      <input
                        type="text"
                        value={clientGuestName}
                        onChange={(e) => setClientGuestName(e.target.value)}
                        placeholder="Ex: João"
                        className="w-full min-h-[42px] bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:border-amber-500 outline-none"
                      />
                    </div>

                    <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                      {allMesaItems.length === 0 ? (
                        <div className="py-6 text-center text-xs text-slate-500">
                          Nenhum pedido enviado nesta mesa ainda.
                        </div>
                      ) : (
                        allMesaItems.map((item) => (
                          <div
                            key={item.id}
                            className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-white">
                                {item.qty}x {item.product_name}
                              </span>
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-amber-300">
                                {item.status}
                              </span>
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-slate-400">
                              <span>Por: {item.guest_name}</span>
                              <span className="font-bold text-slate-200">
                                R$ {(item.unit_price * item.qty).toFixed(2)}
                              </span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    <div className="pt-3 border-t border-slate-800 space-y-3">
                      <div className="flex justify-between items-center text-sm font-bold">
                        <span className="text-slate-300">Total Aberto na Mesa:</span>
                        <span className="text-amber-400 text-base font-extrabold">
                          R$ {totalMesa.toFixed(2)}
                        </span>
                      </div>

                      {totalMesa > 0 && (
                        <div className="space-y-2">
                          {guestClean && myTotal > 0 && myTotal < totalMesa && (
                            <button
                              type="button"
                              onClick={() => {
                                setShowMobileBagSheet(false)
                                setPixModal({
                                  isOpen: true,
                                  title: `Pagamento PIX • Mesa ${currentTableNum} (${clientGuestName})`,
                                  amount: myTotal,
                                  tableNumber: currentTableNum,
                                  txid: `MESA${currentTableNum}`,
                                  isDelivery: false,
                                  guestName: clientGuestName,
                                })
                              }}
                              className="w-full min-h-[46px] py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs uppercase flex items-center justify-center gap-2 shadow-md cursor-pointer"
                            >
                              <QrCode className="w-4 h-4 shrink-0" />
                              <span>Pagar Minha Parte (R$ {myTotal.toFixed(2)}) via PIX</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              setShowMobileBagSheet(false)
                              setPixModal({
                                isOpen: true,
                                title: `Pagamento PIX Total • Mesa ${currentTableNum}`,
                                amount: totalMesa,
                                tableNumber: currentTableNum,
                                txid: `MESA${currentTableNum}`,
                                isDelivery: false,
                                guestName: clientGuestName,
                              })
                            }}
                            className="w-full min-h-[46px] py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-extrabold text-xs uppercase flex items-center justify-center gap-2 shadow-md cursor-pointer"
                          >
                            <QrCode className="w-4 h-4 shrink-0" />
                            <span>Pagar Conta Total (R$ {totalMesa.toFixed(2)}) via PIX</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              handleCallWaiter(currentTableNum, 'Pedir a Conta')
                              setShowMobileBagSheet(false)
                            }}
                            className="w-full min-h-[44px] py-2 rounded-xl bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-700 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Bell className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                            <span>Pedir a Conta ao Garçom</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )
              })()
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 1: ADIÇÃO DE ITEM / PONTO DA CARNE (BOTTOM-SHEET NO CELULAR)    */}
      {/* ===================================================================== */}
      {selectedProductForModal && (
        <div className="fixed inset-0 bg-slate-950/85 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-slate-900 border-t sm:border border-slate-800 rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="w-12 h-1.5 bg-slate-700 rounded-full mx-auto sm:hidden" />

            <div className="flex justify-between items-start gap-3">
              <div>
                <h3 className="text-lg font-bold text-white">{selectedProductForModal.name}</h3>
                <span className="text-sm font-bold text-amber-400">
                  R$ {selectedProductForModal.price.toFixed(2)}
                </span>
              </div>
              <button
                onClick={() => setSelectedProductForModal(null)}
                className="w-9 h-9 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-400 leading-relaxed">
              {selectedProductForModal.description}
            </p>

            {/* Escolha do Ponto da Carne */}
            {selectedProductForModal.has_meat_point && (
              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-300 block">Ponto da Carne:</label>
                <div className="grid grid-cols-3 gap-2">
                  {['Mal Passado', 'Ao Ponto', 'Bem Passado'].map((pt) => (
                    <button
                      key={pt}
                      onClick={() => setSelectedMeatPoint(pt)}
                      className={`min-h-[44px] py-2 px-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${selectedMeatPoint === pt
                        ? 'bg-amber-500 text-slate-950 border-amber-500'
                        : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                        }`}
                    >
                      {pt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Observações */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-slate-300 block">Observações (opcional):</label>
              <textarea
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
                placeholder="Ex: sem picles, molho à parte, bacon bem tostado"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-white focus:border-amber-500 outline-none h-20 resize-none"
              />
            </div>

            {/* Quantidade */}
            <div className="flex items-center justify-between gap-3 pt-2">
              <div className="flex items-center gap-2 bg-slate-950 p-1 rounded-xl border border-slate-800 shrink-0">
                <button
                  onClick={() => setOrderQty(Math.max(1, orderQty - 1))}
                  className="w-10 h-10 flex items-center justify-center rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold text-base cursor-pointer"
                >
                  -
                </button>
                <span className="text-sm font-bold text-white px-2.5">{orderQty}</span>
                <button
                  onClick={() => setOrderQty(orderQty + 1)}
                  className="w-10 h-10 flex items-center justify-center rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold text-base cursor-pointer"
                >
                  +
                </button>
              </div>

              {clientSubMode === 'delivery' && !store.is_open ? (
                <button
                  type="button"
                  onClick={() =>
                    notify('🔴 A loja está fechada no momento para novos pedidos de delivery!', true)
                  }
                  className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-800 text-rose-300 border border-rose-500/30 font-bold text-xs uppercase flex items-center justify-center gap-1.5 cursor-not-allowed"
                >
                  <Lock className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>Loja Fechada</span>
                </button>
              ) : clientSubMode === 'mesa' && selectedTableObj.status !== 'OCUPADA' ? (
                <button
                  onClick={() => {
                    notify(
                      selectedTableObj.status === 'AGUARDANDO_CONFIRMACAO'
                        ? `A Mesa ${formatTableNumber(clientSelectedTable)} aguarda aprovação do garçom antes de receber pedidos!`
                        : `A Mesa ${formatTableNumber(clientSelectedTable)} está LIVRE. Solicite a abertura com o garçom primeiro!`,
                      true
                    )
                  }}
                  className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-400 font-bold text-xs uppercase transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>Mesa Não Aprovada</span>
                </button>
              ) : (
                <button
                  onClick={() => {
                    if (clientSubMode === 'delivery') {
                      handleAddToCart()
                    } else {
                      handleAddTableOrder(
                        selectedProductForModal,
                        selectedMeatPoint,
                        orderNotes,
                        orderQty,
                        'CLIENTE',
                        formatTableNumber(clientSelectedTable)
                      )
                      setSelectedProductForModal(null)
                    }
                  }}
                  className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 active:scale-95 text-slate-950 font-extrabold text-xs uppercase transition-all cursor-pointer"
                >
                  Confirmar (R$ {(selectedProductForModal.price * orderQty).toFixed(2)})
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL DE LOGIN DA EQUIPE (BOTTOM-SHEET NO CELULAR)                    */}
      {/* ===================================================================== */}
      {showStaffModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-slate-900 border-t sm:border border-slate-800 rounded-t-3xl sm:rounded-3xl max-w-sm w-full p-5 sm:p-6 space-y-5 shadow-2xl relative max-h-[90vh] overflow-y-auto">
            <div className="w-12 h-1.5 bg-slate-700 rounded-full mx-auto sm:hidden" />

            <button
              onClick={() => {
                setShowStaffModal(false)
                setStaffPinInput('')
                setStaffPinError('')
              }}
              className="absolute top-4 right-4 w-9 h-9 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="text-center space-y-1.5">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <h3 className="text-lg font-bold text-white tracking-tight">
                Acesso da Equipe
              </h3>
              <p className="text-xs text-slate-400">
                Área operacional restrita aos colaboradores
              </p>
            </div>

            {/* Seleção de Cargo */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-300 block">
                Selecione seu cargo:
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'GARCOM', label: 'Garçom', icon: UserCheck },
                  { id: 'COZINHA', label: 'Cozinha', icon: ChefHat },
                  { id: 'CAIXA', label: 'Caixa', icon: LayoutDashboard },
                ].map(({ id, label, icon: IconComponent }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setStaffRoleSelect(id)
                      setStaffPinError('')
                    }}
                    className={`min-h-[54px] py-2.5 px-2 rounded-xl text-xs font-bold border flex flex-col items-center justify-center gap-1.5 transition-all cursor-pointer ${staffRoleSelect === id
                      ? 'bg-amber-500 text-slate-950 border-amber-500 shadow-md'
                      : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                      }`}
                  >
                    <IconComponent className="w-4 h-4" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Input do PIN */}
            <form onSubmit={handleStaffLogin} className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex justify-between items-center text-xs">
                  <label className="font-semibold text-slate-300">
                    Senha / PIN de Acesso:
                  </label>
                  <span className="text-[11px] text-slate-500 font-mono">
                    {staffRoleSelect === 'CAIXA' ? 'PIN: 9999' : 'PIN: 1234'}
                  </span>
                </div>
                <div className="relative">
                  <input
                    type="password"
                    maxLength={6}
                    autoFocus
                    value={staffPinInput}
                    onChange={(e) => {
                      setStaffPinInput(e.target.value)
                      setStaffPinError('')
                    }}
                    placeholder="••••"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl py-3 px-4 text-center font-mono text-2xl tracking-[0.4em] text-white focus:border-amber-500 outline-none"
                  />
                  <KeyRound className="w-4 h-4 text-slate-600 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
                {staffPinError && (
                  <p className="text-[11px] text-rose-400 font-medium text-center">
                    {staffPinError}
                  </p>
                )}
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowStaffModal(false)
                    setStaffPinInput('')
                    setStaffPinError('')
                  }}
                  className="flex-1 min-h-[44px] py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[44px] py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs uppercase shadow transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Unlock className="w-3.5 h-3.5 stroke-[2.5]" />
                  Liberar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 2: PAGAMENTO PIX REAL (BOTTOM-SHEET NO CELULAR)                 */}
      {/* ===================================================================== */}
      {pixModal.isOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/85 backdrop-blur-md">
          <div className="bg-slate-900 border-t sm:border border-slate-800 rounded-t-3xl sm:rounded-3xl max-w-sm w-full p-5 sm:p-6 space-y-4 shadow-2xl relative max-h-[90vh] overflow-y-auto">
            <div className="w-12 h-1.5 bg-slate-700 rounded-full mx-auto sm:hidden" />

            <button
              onClick={() => {
                setPixModal({ ...pixModal, isOpen: false })
                setCopiedPix(false)
              }}
              className="absolute top-4 right-4 w-9 h-9 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-all cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="text-center space-y-1">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs font-bold mb-1">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Pagamento Instantâneo via PIX</span>
              </div>
              <h3 className="text-base sm:text-lg font-extrabold text-white pr-6">
                {pixModal.title || 'Pagamento via PIX'}
              </h3>
              <p className="text-xs text-slate-400">
                Escaneie o QR Code no app do seu banco ou use o Copia e Cola
              </p>
            </div>

            <div className="p-3 rounded-2xl bg-slate-950 border border-slate-800 text-center">
              <span className="text-xs text-slate-400 block mb-0.5">Valor a Pagar:</span>
              <div className="text-2xl font-black text-amber-400 tracking-tight">
                R$ {Number(pixModal.amount || 0).toFixed(2)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center justify-center gap-1.5">
                <span>Recebedor: <strong className="text-slate-300">{store.name}</strong></span>
                <span>&bull;</span>
                <span>Chave: <strong className="text-slate-300 font-mono">{store.pix_key || '73999999999'}</strong></span>
              </div>
            </div>

            {(() => {
              const payload = generatePixPayload({
                pixKey: store.pix_key || '73999999999',
                merchantName: store.name || 'Point da Praca',
                merchantCity: store.city || 'Itororo',
                amount: pixModal.amount,
                txid: pixModal.txid || (pixModal.tableNumber ? `MESA${pixModal.tableNumber}` : 'PEDEAQUI'),
              })

              return (
                <div className="space-y-3.5">
                  <div className="flex justify-center">
                    <div className="p-3 bg-white rounded-2xl shadow-xl border-4 border-emerald-500/20">
                      <QRCodeSVG
                        value={payload}
                        size={170}
                        level="M"
                        includeMargin={false}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span className="font-semibold text-slate-300">Código Pix Copia e Cola:</span>
                      <span className="text-[10px] text-slate-500">Padrão BR Code EMV</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 font-mono text-[10px] text-slate-400 break-all max-h-16 overflow-y-auto select-all">
                      {payload}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        if (typeof navigator !== 'undefined' && navigator.clipboard) {
                          navigator.clipboard.writeText(payload)
                          setCopiedPix(true)
                          notify('📋 Código Pix Copia e Cola copiado com sucesso!')
                          setTimeout(() => setCopiedPix(false), 3000)
                        }
                      }}
                      className={`w-full min-h-[46px] py-2.5 rounded-xl font-extrabold text-xs flex items-center justify-center gap-2 transition-all shadow-md cursor-pointer ${copiedPix
                        ? 'bg-emerald-500 text-slate-950'
                        : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                        }`}
                    >
                      {copiedPix ? (
                        <>
                          <Check className="w-4 h-4 stroke-[3]" />
                          <span>Código Copiado com Sucesso!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-4 h-4 stroke-[2.5]" />
                          <span>Copiar Código Pix Copia e Cola</span>
                        </>
                      )}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={async () => {
                      const amountFormatted = Number(pixModal.amount || 0).toFixed(2)
                      if (pixModal.tableNumber) {
                        const tableNum = formatTableNumber(pixModal.tableNumber)
                        const reason = `Pagamento via PIX realizado (R$ ${amountFormatted})! ${pixModal.guestName ? `[${pixModal.guestName}]` : ''}`
                        await handleCallWaiter(tableNum, reason)
                        notify(`✅ Pagamento Pix avisado com sucesso para a Mesa ${tableNum}! O garçom e o caixa foram notificados.`)
                      } else if (pixModal.isDelivery) {
                        notify(`✅ Pagamento Pix (R$ ${amountFormatted}) informado para o seu delivery!`)
                      } else {
                        notify(`✅ Pagamento Pix de R$ ${amountFormatted} registrado com sucesso!`)
                      }
                      setPixModal({ ...pixModal, isOpen: false })
                      setCopiedPix(false)
                    }}
                    className="w-full min-h-[46px] py-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>Já fiz o Pix (Avisar Caixa / Garçom)</span>
                  </button>
                </div>
              )
            })()}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MODAL 3: FECHAMENTO DE MESA (BOTTOM-SHEET NO CELULAR)                 */}
      {/* ===================================================================== */}
      {closeTableModal.isOpen &&
        (() => {
          const tableNumClean = formatTableNumber(closeTableModal.tableNumber)
          const tableItems = tableOrderItems.filter(
            (i) => formatTableNumber(i.table_number) === tableNumClean && !i.paid
          )
          const totalBill = tableItems.reduce((acc, curr) => acc + curr.unit_price * curr.qty, 0)

          return (
            <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/85 backdrop-blur-sm">
              <div className="bg-slate-900 border-t sm:border border-slate-800 rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-2xl relative max-h-[90vh] overflow-y-auto">
                <div className="w-12 h-1.5 bg-slate-700 rounded-full mx-auto sm:hidden" />

                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div>
                    <h3 className="text-lg font-extrabold text-white flex items-center gap-2">
                      <DollarSign className="w-5 h-5 text-emerald-400" />
                      <span>Fechamento &bull; Mesa {tableNumClean}</span>
                    </h3>
                    <p className="text-xs text-slate-400">
                      Confira os itens consumidos antes de encerrar e liberar a mesa
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCloseTableModal({ ...closeTableModal, isOpen: false })}
                    className="w-9 h-9 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                  {tableItems.length === 0 ? (
                    <div className="py-4 text-center text-xs text-slate-500">
                      Nenhum item pendente nesta mesa.
                    </div>
                  ) : (
                    tableItems.map((item) => (
                      <div
                        key={item.id}
                        className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 text-xs flex items-center justify-between gap-2"
                      >
                        <div>
                          <div className="font-semibold text-white">
                            {item.qty}x {item.product_name}
                          </div>
                          <div className="text-[11px] text-slate-500">Cliente: {item.guest_name}</div>
                        </div>
                        <span className="font-bold text-slate-200 shrink-0">
                          R$ {(item.unit_price * item.qty).toFixed(2)}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-300 block">
                    Forma de Recebimento no Caixa:
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {['PIX', 'CARTÃO', 'DINHEIRO'].map((method) => (
                      <button
                        key={method}
                        type="button"
                        onClick={() => setCloseTableModal({ ...closeTableModal, paymentMethod: method })}
                        className={`min-h-[44px] py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${closeTableModal.paymentMethod === method
                          ? 'bg-amber-500 text-slate-950 border-amber-500'
                          : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                          }`}
                      >
                        {method}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-400">Total a Receber:</span>
                  <span className="text-2xl font-black text-amber-400">
                    R$ {totalBill.toFixed(2)}
                  </span>
                </div>

                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setCloseTableModal({ ...closeTableModal, isOpen: false })
                      setPixModal({
                        isOpen: true,
                        title: `Cobrança PIX • Mesa ${tableNumClean}`,
                        amount: totalBill,
                        tableNumber: tableNumClean,
                        txid: `MESA${tableNumClean}`,
                        isDelivery: false,
                        guestName: '',
                      })
                    }}
                    className="w-full min-h-[44px] py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    <QrCode className="w-4 h-4" />
                    <span>Exibir QR Code PIX para o Cliente</span>
                  </button>

                  <button
                    type="button"
                    onClick={async () => {
                      await handleCloseTableBill(tableNumClean)
                      setCloseTableModal({ ...closeTableModal, isOpen: false })
                    }}
                    className="w-full min-h-[48px] py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.99] text-slate-950 font-extrabold text-xs uppercase tracking-wide flex items-center justify-center gap-2 shadow-lg transition-all cursor-pointer"
                  >
                    <CheckCircle className="w-4 h-4 stroke-[2.5]" />
                    <span>Confirmar Recebimento &amp; Liberar Mesa</span>
                  </button>
                </div>
              </div>
            </div>
          )
        })()}

      {/* ===================================================================== */}
      {/* MODAL 4: WHATSAPP MOTOQUEIRO (BOTTOM-SHEET NO CELULAR)                */}
      {/* ===================================================================== */}
      {motoboyModal.isOpen &&
        motoboyModal.delivery &&
        (() => {
          const del = motoboyModal.delivery
          const effectivePhoneInput =
            motoboyModal.phoneOverride !== null
              ? motoboyModal.phoneOverride
              : store.motoboy_whatsapp || ''
          const formattedTarget = formatWhatsAppPhoneBr(effectivePhoneInput)
          const slipText = buildMotoboySlipText(del, store)
          const waUrl = buildMotoboyWhatsAppUrl(del, store, effectivePhoneInput)

          return (
            <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/85 backdrop-blur-sm">
              <div className="bg-slate-900 border-t sm:border border-slate-800 rounded-t-3xl sm:rounded-3xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-2xl relative max-h-[90vh] overflow-y-auto">
                <div className="w-12 h-1.5 bg-slate-700 rounded-full mx-auto sm:hidden" />

                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div>
                    <h3 className="text-lg font-extrabold text-white flex items-center gap-2">
                      <Bike className="w-5 h-5 text-emerald-400" />
                      <span>Despacho WhatsApp Motoqueiro</span>
                    </h3>
                    <p className="text-xs text-slate-400">
                      Envie a ficha pronta direto para o WhatsApp do entregador
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setMotoboyModal({ isOpen: false, delivery: null, phoneOverride: null })
                    }
                    className="w-9 h-9 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-300 flex items-center justify-between">
                    <span>WhatsApp do Motoqueiro:</span>
                    {formattedTarget && (
                      <span className="text-[11px] font-mono text-emerald-400">
                        wa.me/{formattedTarget}
                      </span>
                    )}
                  </label>
                  <input
                    type="text"
                    value={effectivePhoneInput}
                    onChange={(e) =>
                      setMotoboyModal({ ...motoboyModal, phoneOverride: e.target.value })
                    }
                    placeholder="Ex: (73) 99988-7766 (ou deixe vazio p/ escolher contato)"
                    className="w-full min-h-[44px] bg-slate-950 border border-slate-800 focus:border-emerald-500 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-300">Prévia da Ficha de Entrega:</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof navigator !== 'undefined' && navigator.clipboard) {
                          navigator.clipboard.writeText(slipText)
                          notify('📋 Ficha de entrega copiada!')
                        }
                      }}
                      className="text-amber-400 hover:text-amber-300 font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copiar Ficha</span>
                    </button>
                  </div>
                  <pre className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-slate-300 whitespace-pre-wrap font-sans leading-relaxed max-h-48 overflow-y-auto">
                    {slipText}
                  </pre>
                </div>

                <div className="space-y-2 pt-1">
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      if (del.status === 'EM_PREPARO') {
                        handleUpdateDeliveryStatus(del.id, 'SAIU_ENTREGA')
                      }
                      setMotoboyModal({ isOpen: false, delivery: null, phoneOverride: null })
                    }}
                    className="w-full min-h-[48px] py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.99] text-slate-950 font-extrabold text-xs uppercase tracking-wide flex items-center justify-center gap-2 shadow-lg transition-all"
                  >
                    <MessageCircle className="w-4 h-4 stroke-[2.5]" />
                    <span>
                      {formattedTarget
                        ? 'Abrir Conversa do Motoqueiro no Zap'
                        : 'Escolher Motoqueiro no WhatsApp'}
                    </span>
                  </a>
                </div>
              </div>
            </div>
          )
        })()}

      {/* FOOTER (Com margem inferior extra no celular do cliente por causa da barra fixa) */}
      <footer
        className={`border-t border-slate-800/80 px-4 sm:px-6 pt-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 ${effectiveView === 'cliente' ? 'pb-24 lg:pb-4' : 'pb-4'
          }`}
      >
        <div className="flex items-center gap-2.5">
          <PedeAquiMark size={18} />
          <span>
            <strong className="font-extrabold" style={{ color: effectiveView === 'cliente' ? BRAND.grafite : '#FFFFFF' }}>
              Pede
            </strong>
            <strong className="font-extrabold" style={{ color: BRAND.brasa }}>Aqui</strong>
            {' '}&bull; {store.name} &bull; Cardápio Digital &bull; Sincronização Realtime
          </span>
        </div>

        <div>
          {staffSession ? (
            <div className="flex items-center gap-2 text-slate-400">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>
                Equipe:{' '}
                <strong className="text-emerald-400 font-semibold">
                  {staffSession.role === 'CAIXA'
                    ? 'Caixa / Gerente'
                    : staffSession.role === 'COZINHA'
                      ? 'Cozinha KDS'
                      : 'Garçom'}
                </strong>
              </span>
              <button
                onClick={handleStaffLogout}
                className="ml-2 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-rose-400 hover:text-rose-300 font-semibold transition-colors flex items-center gap-1"
                title="Sair da área da equipe"
              >
                <LogOut className="w-3 h-3" />
                <span>Sair</span>
              </button>
            </div>
          ) : (
            <button
              onClick={() => setShowStaffModal(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-slate-500 hover:text-slate-300 hover:bg-slate-900 border border-transparent hover:border-slate-800 transition-all font-medium"
              title="Acesso exclusivo para funcionários (PIN)"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Área da Equipe</span>
            </button>
          )}
        </div>
      </footer>
    </div>
  )
}
