import * as THREE from 'three'

/** Original low-poly social atrium. Kept intentionally lightweight for mobile devices. */
export class HubScene {
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(72, 1, 0.1, 90)
  private renderer: THREE.WebGLRenderer
  private observer: ResizeObserver
  private raf = 0
  private keys = new Set<string>()
  private yaw = 0
  private pitch = 0
  private pos = new THREE.Vector3(0, 0, 9)
  private ball?: THREE.Mesh
  private held = false
  private ballVelocity = new THREE.Vector3()
  private touchMove = new THREE.Vector2()
  private touchPad?: HTMLDivElement
  private touchPointer = -1
  private pointerDown = false
  private lastX = 0
  private lastY = 0
  private last = 0
  private watchButtonDown = false
  private watchMenuOpen = false
  private readonly onKeyDown = (e: KeyboardEvent) => { this.keys.add(e.code); if (e.code === 'KeyE' || e.code === 'Space') this.interact(); if (e.code === 'KeyM' || e.code === 'Tab') { e.preventDefault(); this.onOpenWatch() } if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code)) e.preventDefault() }
  private readonly onKeyUp = (e: KeyboardEvent) => this.keys.delete(e.code)
  private readonly onPointerDown = (e: PointerEvent) => { this.pointerDown = true; this.lastX = e.clientX; this.lastY = e.clientY; this.renderer.domElement.setPointerCapture(e.pointerId) }
  private readonly onPointerUp = () => { this.pointerDown = false }
  private readonly onPointerMove = (e: PointerEvent) => { if (!this.pointerDown) return; this.yaw -= (e.clientX - this.lastX) * .004; this.pitch = THREE.MathUtils.clamp(this.pitch - (e.clientY - this.lastY) * .003, -1, 1); this.lastX = e.clientX; this.lastY = e.clientY }
  private readonly onClick = () => this.interact()

  constructor(private host: HTMLElement, private readonly onOpenWatch: () => void = () => undefined) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'low-power' })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.25))
    this.renderer.setSize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.shadowMap.enabled = false
    this.renderer.domElement.className = 'hub-canvas'
    host.append(this.renderer.domElement)
    this.createTouchControls()
    this.scene.background = new THREE.Color('#b9d8e5')
    this.scene.fog = new THREE.Fog('#b9d8e5', 34, 72)
    this.scene.add(new THREE.HemisphereLight(0xf3fbff, 0x73828a, 2.2))
    const sun = new THREE.DirectionalLight(0xfff0d8, 1.65); sun.position.set(-8, 14, 5); this.scene.add(sun)
    const fill = new THREE.DirectionalLight(0x69c9ff, .55); fill.position.set(8, 7, -9); this.scene.add(fill)
    this.build()
    this.observer = new ResizeObserver(() => this.resize()); this.observer.observe(host)
    window.addEventListener('keydown', this.onKeyDown); window.addEventListener('keyup', this.onKeyUp)
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown)
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp)
    this.renderer.domElement.addEventListener('pointercancel', this.onPointerUp)
    this.renderer.domElement.addEventListener('pointermove', this.onPointerMove)
    this.renderer.domElement.addEventListener('click', this.onClick)
    this.last = performance.now(); this.raf = requestAnimationFrame(this.frame)
  }

  dispose(): void {
    cancelAnimationFrame(this.raf); this.observer.disconnect()
    window.removeEventListener('keydown', this.onKeyDown); window.removeEventListener('keyup', this.onKeyUp)
    const c = this.renderer.domElement
    this.touchPad?.remove()
    this.touchMove.set(0, 0)
    c.removeEventListener('pointerdown', this.onPointerDown); c.removeEventListener('pointerup', this.onPointerUp)
    c.removeEventListener('pointercancel', this.onPointerUp); c.removeEventListener('pointermove', this.onPointerMove); c.removeEventListener('click', this.onClick)
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>()
    this.scene.traverse(o => { if (o instanceof THREE.Mesh) { geometries.add(o.geometry); for (const m of Array.isArray(o.material) ? o.material : [o.material]) { materials.add(m); for (const value of Object.values(m)) if (value instanceof THREE.Texture) value.dispose() } } })
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose()); this.renderer.dispose(); c.remove()
  }

  visitDoor(index: number): void {
    const safeIndex = Math.max(0, Math.min(3, Math.trunc(index)))
    this.playTeleportHum()
    this.pos.set(-8.25 + safeIndex * 5.5, 0, -12.6)
    this.yaw = 0
    this.pitch = 0
  }

  /** A short, original sci-fi teleport tone; it is not a recording from another game. */
  private playTeleportHum(): void {
    try {
      const audio = new window.AudioContext()
      const now = audio.currentTime
      const master = audio.createGain()
      const filter = audio.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(720, now)
      filter.frequency.exponentialRampToValueAtTime(260, now + .62)
      master.gain.setValueAtTime(.0001, now)
      master.gain.exponentialRampToValueAtTime(.075, now + .07)
      master.gain.exponentialRampToValueAtTime(.0001, now + .68)
      filter.connect(master)
      master.connect(audio.destination)

      const tone = audio.createOscillator()
      tone.type = 'sine'
      tone.frequency.setValueAtTime(185, now)
      tone.frequency.exponentialRampToValueAtTime(92, now + .64)
      tone.connect(filter)
      tone.onended = () => { void audio.close() }
      tone.start(now)
      tone.stop(now + .7)

      const shimmer = audio.createOscillator()
      const shimmerGain = audio.createGain()
      shimmer.type = 'triangle'
      shimmer.frequency.setValueAtTime(370, now)
      shimmer.frequency.exponentialRampToValueAtTime(184, now + .58)
      shimmerGain.gain.setValueAtTime(.0001, now)
      shimmerGain.gain.exponentialRampToValueAtTime(.018, now + .06)
      shimmerGain.gain.exponentialRampToValueAtTime(.0001, now + .58)
      shimmer.connect(shimmerGain)
      shimmerGain.connect(master)
      shimmer.start(now)
      shimmer.stop(now + .6)
    } catch {
      // Audio is optional; teleporting must still work if sound is unavailable.
    }
  }

  setWatchMenuOpen(open: boolean): void { this.watchMenuOpen = open }

  private build(): void {
    const mat = (color: string, roughness = .88) => new THREE.MeshStandardMaterial({ color, roughness })
    const box = (x:number,y:number,z:number,w:number,h:number,d:number,color:string) => { const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat(color)); m.position.set(x,y,z); this.scene.add(m); return m }
    const floor=new THREE.Mesh(new THREE.PlaneGeometry(38,34),mat('#e9eee7')); floor.rotation.x=-Math.PI/2; floor.position.y=-.08; this.scene.add(floor)
    box(0,5,-17,38,10,.5,'#d3e4e8'); box(-19,5,0,.5,10,34,'#d1e3e6'); box(19,5,0,.5,10,34,'#d1e3e6'); box(0,5,17,38,10,.5,'#d3e4e8')
    box(0,10,0,38,.22,34,'#d9e9eb')
    for(let i=0;i<6;i++) box(-15+i*6,9.8,0,.12,.16,32,'#b8d0d8')
    // Bright central landmark, open atrium, and view across an elevated overlook.
    const basin=new THREE.Mesh(new THREE.CylinderGeometry(2.3,2.5,.22,12),mat('#82c7dc')); basin.position.set(0,.1,-1); this.scene.add(basin)
    const water=new THREE.Mesh(new THREE.CircleGeometry(1.9,20),new THREE.MeshBasicMaterial({color:'#67d3ee',transparent:true,opacity:.55})); water.rotation.x=-Math.PI/2; water.position.set(0,.23,-1); this.scene.add(water)
    const center=new THREE.Mesh(new THREE.CylinderGeometry(.28,.48,.6,8),mat('#eff8f4')); center.position.set(0,.42,-1); this.scene.add(center)
    for(const x of [-15,15]) { box(x,2.75,-1,7,.32,9,'#d7e5e9'); box(x,3.15,3.45,7,.13,.16,'#a2c4d0'); box(x,1.5,7,5,.3,4,'#d7e5e9') }
    // stepped lounge seating and cafe counters
    for(const [x,z,c] of [[-7,0,'#78bbcc'],[-7,5,'#bea9d5'],[6,0,'#8dc4aa'],[6,5,'#e5b987']] as [number,number,string][]) {
      box(x,.34,z,2.5,.55,1,c); box(x,.84,z-.4,2.5,.8,.24,c); box(x,.18,z+1.4,1.15,.18,.85,'#d6e4e2')
    }
    box(-11,.62,-10,4,.95,1.1,'#b38668'); box(-11,1.15,-10,4,.12,1.2,'#f0d4a7'); box(-11,2.2,-10,4,1.8,.18,'#344653')
    this.label('COMMON ROOM · CAFE',-11,2.45,-9.85,3.4,.35)
    // original activity gates
    const colors=['#f08a53','#58b9c9','#9275d1','#77ba83']
    const titles=['COURT','CREATIVE LAB','PUZZLE GARDEN','OPEN MIC']
    titles.forEach((t,i)=>{const x=-8.25+i*5.5; box(x,1.55,-15.8,3.1,3.4,.3,'#354653'); box(x,1.55,-15.6,2.62,2.92,.08,colors[i]); box(x,1.55,-15.48,2.28,2.58,.06,'#dae9e8'); this.label(t,x,1.55,-15.35,2.2,.42)})
    // elevated overlook, open railing and visible from spawn
    box(0,3.5,-7.4,13,.3,2.6,'#d8e6e9'); box(0,4,-6.05,13,.16,.14,'#95bdca')
    for(let x=-6;x<=6;x+=2) box(x,3.85,-6.05,.12,.6,.12,'#95bdca')
    this.label('UPPER OVERLOOK',0,4.35,-6,4,.4)
    // notice screen with simple locally drawn content
    const canvas=document.createElement('canvas'); canvas.width=512; canvas.height=256
    const ctx=canvas.getContext('2d')!; ctx.fillStyle='#203448';ctx.fillRect(0,0,512,256);ctx.fillStyle='#91ebd1';ctx.font='bold 30px system-ui';ctx.fillText('TODAY AT THE COMMONS',22,55);ctx.fillStyle='#f5f2e9';ctx.font='22px system-ui';ctx.fillText('Open play  •  Meet & make',22,112);ctx.fillText('Try a new gate with friends',22,158);ctx.fillText('Be kind. Everyone belongs.',22,210)
    const tex=new THREE.CanvasTexture(canvas); tex.colorSpace=THREE.SRGBColorSpace
    const board=new THREE.Mesh(new THREE.PlaneGeometry(5.1,2.55),new THREE.MeshBasicMaterial({map:tex})); board.position.set(0,3.4,-11.05); this.scene.add(board)
    // compact basketball practice area with pickup / toss
    box(10,.02,5,13,.07,10,'#d2e3e6'); box(16.1,3,5, .18,1.6,2.1,'#f6f4ec'); const pole=new THREE.Mesh(new THREE.CylinderGeometry(.08,.12,2.9,7),mat('#687b83'));pole.position.set(17.1,1.5,5);this.scene.add(pole)
    const hoop=new THREE.Mesh(new THREE.TorusGeometry(.48,.055,5,18),mat('#ed8747'));hoop.position.set(15.7,2.15,5);hoop.rotation.y=Math.PI/2;this.scene.add(hoop)
    this.ball=new THREE.Mesh(new THREE.SphereGeometry(.32,12,9),mat('#ef813d'));this.ball.position.set(8,.34,4);this.scene.add(this.ball)
    for(let i=0;i<5;i++) box(9,.035,1+i*2,.05,.01,1,'#f5f7ee')
    // mirror station near spawn
    box(-5.8,1.45,7,3.3,3,.3,'#455b6a'); const mirror=new THREE.Mesh(new THREE.PlaneGeometry(2.65,2.55),new THREE.MeshBasicMaterial({color:'#bce8f2',transparent:true,opacity:.6}));mirror.position.set(-5.8,1.5,6.82);this.scene.add(mirror);box(-5.8,.1,7,2.4,.2,1.5,'#a8c6d0');this.label('MIRROR · YOUR AVATAR',-5.8,3.3,6.75,3.7,.36)
  }

  private createTouchControls(): void {
    if (!navigator.maxTouchPoints) return
    this.host.style.position = 'relative'
    const pad = document.createElement('div')
    pad.setAttribute('aria-label', 'Movement joystick')
    pad.setAttribute('role', 'group')
    Object.assign(pad.style, {
      position: 'absolute', left: 'max(18px, env(safe-area-inset-left))', bottom: 'max(22px, env(safe-area-inset-bottom))',
      width: '116px', height: '116px', borderRadius: '50%', border: '2px solid rgba(255,255,255,.45)',
      background: 'rgba(12,24,34,.32)', backdropFilter: 'blur(5px)', zIndex: '4', touchAction: 'none',
      display: 'grid', placeItems: 'center', userSelect: 'none'
    })
    const knob = document.createElement('div')
    Object.assign(knob.style, {
      width: '48px', height: '48px', borderRadius: '50%', background: 'rgba(245,250,255,.78)',
      border: '2px solid rgba(255,255,255,.9)', boxShadow: '0 3px 12px rgba(0,0,0,.25)',
      pointerEvents: 'none', transform: 'translate(0,0)'
    })
    pad.append(knob)
    const update = (event: PointerEvent) => {
      const rect = pad.getBoundingClientRect()
      const dx = event.clientX - (rect.left + rect.width / 2)
      const dy = event.clientY - (rect.top + rect.height / 2)
      const radius = rect.width * .34
      const length = Math.hypot(dx, dy)
      const scale = length > radius ? radius / length : 1
      const x = dx * scale, y = dy * scale
      this.touchMove.set(x / radius, -y / radius)
      knob.style.transform = `translate(${x}px,${y}px)`
    }
    pad.addEventListener('pointerdown', event => {
      event.preventDefault()
      this.touchPointer = event.pointerId
      pad.setPointerCapture(event.pointerId)
      update(event)
    })
    pad.addEventListener('pointermove', event => { if (event.pointerId === this.touchPointer) update(event) })
    const release = (event: PointerEvent) => {
      if (event.pointerId !== this.touchPointer) return
      this.touchPointer = -1
      this.touchMove.set(0, 0)
      knob.style.transform = 'translate(0,0)'
    }
    pad.addEventListener('pointerup', release)
    pad.addEventListener('pointercancel', release)
    const action = document.createElement('button')
    action.type = 'button'
    action.textContent = 'TAP'
    action.setAttribute('aria-label', 'Interact or pick up the ball')
    Object.assign(action.style, {
      position: 'absolute', right: 'max(20px, env(safe-area-inset-right))', bottom: 'max(30px, env(safe-area-inset-bottom))',
      width: '68px', height: '68px', borderRadius: '50%', border: '2px solid rgba(255,255,255,.8)',
      background: 'rgba(27,48,62,.72)', color: '#fff', font: '800 13px system-ui', letterSpacing: '.08em',
      zIndex: '4', touchAction: 'manipulation', boxShadow: '0 4px 18px rgba(0,0,0,.25)'
    })
    action.addEventListener('click', event => { event.stopPropagation(); this.interact() })
    this.host.append(pad, action)
    this.touchPad = pad
  }

  private label(text:string,x:number,y:number,z:number,w:number,h:number):void {
    const canvas=document.createElement('canvas'); canvas.width=512;canvas.height=128;const c=canvas.getContext('2d')!;c.fillStyle='#243544';c.fillRect(0,0,512,128);c.fillStyle='#ffffff';c.font='bold 36px system-ui';c.textAlign='center';c.textBaseline='middle';c.fillText(text,256,64,490)
    const t=new THREE.CanvasTexture(canvas);t.colorSpace=THREE.SRGBColorSpace;const m=new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshBasicMaterial({map:t,transparent:true,side:THREE.DoubleSide}));m.position.set(x,y,z);this.scene.add(m)
  }
  private interact():void {
    if(!this.ball)return
    if(this.held){this.held=false;this.ballVelocity.set(-Math.sin(this.yaw)*7,3.2,-Math.cos(this.yaw)*7);return}
    if(this.camera.position.distanceTo(this.ball.position)<2.7){this.held=true;this.ballVelocity.set(0,0,0)}
  }
  private frame=(now:number):void=>{
    const dt=Math.min(.04,(now-this.last)/1000);this.last=now
    const pad=navigator.getGamepads?.().find(p=>p?.connected);const key=(...names:string[])=>names.some(n=>this.keys.has(n))
    const watchDown=Boolean(pad?.buttons[3]?.pressed)
    if(watchDown&&!this.watchButtonDown)this.onOpenWatch()
    this.watchButtonDown=watchDown
    if(this.watchMenuOpen){this.renderer.render(this.scene,this.camera);this.raf=requestAnimationFrame(this.frame);return}
    const lx=pad?.axes[2]??0,ly=pad?.axes[3]??0
    if(Math.abs(lx)>.12)this.yaw-=lx*2*dt;if(Math.abs(ly)>.12)this.pitch=THREE.MathUtils.clamp(this.pitch+ly*1.5*dt,-1,1)
    const ix=(Number(key('KeyD','ArrowRight'))-Number(key('KeyA','ArrowLeft')))+(Math.abs(pad?.axes[0]??0)>.18?(pad!.axes[0]??0):0)+this.touchMove.x
    const iy=(Number(key('KeyW','ArrowUp'))-Number(key('KeyS','ArrowDown')))-(Math.abs(pad?.axes[1]??0)>.18?(pad!.axes[1]??0):0)+this.touchMove.y
    const forward=new THREE.Vector3(-Math.sin(this.yaw),0,-Math.cos(this.yaw)),right=new THREE.Vector3(Math.cos(this.yaw),0,-Math.sin(this.yaw));const move=right.multiplyScalar(ix).add(forward.multiplyScalar(iy));if(move.lengthSq()>1)move.normalize();this.pos.addScaledVector(move,4.2*dt);this.pos.x=THREE.MathUtils.clamp(this.pos.x,-18,18);this.pos.z=THREE.MathUtils.clamp(this.pos.z,-15.5,15.5)
    if(this.held&&this.ball){this.ball.position.copy(this.camera.position).addScaledVector(forward,1).add(new THREE.Vector3(0,-.55,0))} else if(this.ball){this.ballVelocity.y-=9.8*dt;this.ball.position.addScaledVector(this.ballVelocity,dt);if(this.ball.position.y<.32){this.ball.position.y=.32;this.ballVelocity.y=Math.max(0,-this.ballVelocity.y*.48);this.ballVelocity.x*=.96;this.ballVelocity.z*=.96}}

    this.camera.position.set(this.pos.x,1.62,this.pos.z);this.camera.rotation.order='YXZ';this.camera.rotation.set(this.pitch,this.yaw,0);this.renderer.render(this.scene,this.camera);this.raf=requestAnimationFrame(this.frame)
  }
  private resize():void{const w=Math.max(1,this.host.clientWidth),h=Math.max(1,this.host.clientHeight);this.camera.aspect=w/h;this.camera.updateProjectionMatrix();this.renderer.setSize(w,h)}
}
