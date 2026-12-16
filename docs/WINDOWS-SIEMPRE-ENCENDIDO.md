# Dejar un PC con Windows trabajando siempre (por ejemplo, un portátil ASUS con Ryzen dedicado solo al motor)

Esta guía es para cuando el computador se usa **solo** para el Motor de Contenido y queda encendido día y noche. Claude la sigue en el paso 12 de `/instalar`, con permiso de la persona antes de cada cambio.

## 1. Que no se duerma enchufado

En PowerShell (no hace falta abrirlo como administrador):

```powershell
powercfg /change standby-timeout-ac 0      # nunca suspender con el cargador puesto
powercfg /change hibernate-timeout-ac 0    # nunca hibernar con el cargador puesto
powercfg /change monitor-timeout-ac 10     # la pantalla sí se apaga a los 10 minutos (ahorra y no estorba)
powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0   # cerrar la tapa con cargador: no hacer nada
powercfg /setactive SCHEME_CURRENT
```

Con batería se deja como venía: si se va la luz, el portátil se suspende solo y no se daña.

## 2. Máximo rendimiento

Configuración → Sistema → Energía y batería → **Modo de energía: Máximo rendimiento** (con el cargador puesto). En los ASUS, en MyASUS o Armoury Crate elige el modo **Rendimiento** (o Turbo) para que el editor de video y la transcripción usen todos los núcleos del Ryzen.

## 3. Cuidar la batería

Un portátil enchufado todo el tiempo se desgasta si la batería se queda al 100 %. En MyASUS → Personalización → Energía y rendimiento → **Carga de salud de la batería: modo Mantenimiento (60 %) o Equilibrado (80 %)**. En Armoury Crate se llama "Límite de carga de la batería".

## 4. Que las actualizaciones no lo reinicien a la hora de la corrida

Configuración → Windows Update → Opciones avanzadas → **Horas activas**: de 5:00 a. m. a 11:00 p. m. Así, si Windows necesita reiniciarse, lo hace de madrugada.

## 5. La sesión tiene que quedar iniciada

Las tareas automáticas corren con la sesión de Windows **iniciada** (puede estar bloqueada con Windows + L). Después de un reinicio, alguien tiene que entrar con su PIN o contraseña una vez; el panel y las tareas arrancan solos al iniciar sesión.

No configures el inicio de sesión automático sin contraseña: deja el equipo abierto para cualquiera que lo tenga en las manos.

## 6. Dónde ponerlo

- Sobre una superficie dura y con las rejillas libres (nunca sobre una cama o un sofá). El editor de video calienta.
- Con el cargador original y, si se puede, conectado a un regulador o UPS.
- Con internet estable; mejor por cable si el portátil tiene puerto de red.

## 7. Comprobar que quedó bien

```powershell
powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE   # "Índice de configuración de corriente alterna actual: 0x00000000"
Get-ScheduledTask MotorContenido-*                      # las tres tareas en estado Ready
```

Y al día siguiente: el plan de la mañana tiene que estar en el panel (`http://127.0.0.1:4747`) sin que nadie haya tocado nada. Los registros quedan en `%LOCALAPPDATA%\motor-contenido\logs\`.
