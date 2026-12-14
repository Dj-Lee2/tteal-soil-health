import { ArrowLeft } from 'lucide-react'
import { Link } from 'react-router'

export function NotFoundPage() {
  return (
    <div className="not-found">
      <h1>요청한 화면을 찾을 수 없습니다.</h1>
      <p>주소가 바뀌었거나 없는 화면입니다.</p>
      <Link className="button button--secondary" to="/"><ArrowLeft size={18} aria-hidden="true" />처음 화면으로</Link>
    </div>
  )
}
