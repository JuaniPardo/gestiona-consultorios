import { beforeEach, expect, it } from 'vitest'
import { authToken } from '@/core/http/client'
import { patientsApi } from '@/modules/patients/service'
import { resetDemo } from './seed'
import { DEMO_USERS } from './seed/build'
import { CORVERA } from './seed/corvera'

beforeEach(async () => {
  await resetDemo()
  authToken.set(`demo:${DEMO_USERS.patricia}`)
})

it('la médica pone, cambia y quita la foto de perfil', async () => {
  const before = await patientsApi.get(CORVERA.id, 'pat_002')
  expect(before.avatarId).toBeUndefined()
  const first = await patientsApi.setAvatar(CORVERA.id, 'pat_002')
  const second = await patientsApi.setAvatar(CORVERA.id, 'pat_002')
  expect(second).toMatchObject({ version: before.version })
  // La reemplazada ya no se entrega.
  const images = await patientsApi.avatars(CORVERA.id, [first.avatarId!, second.avatarId!])
  expect(images).toEqual([{ id: second.avatarId, image: expect.stringMatching(/^data:image\/svg/) }])
  expect((await patientsApi.removeAvatar(CORVERA.id, 'pat_002')).avatarId).toBeUndefined()
})

it('recepción la ve, pero no la cambia ni la quita', async () => {
  authToken.set(`demo:${DEMO_USERS.receptionist}`)
  const { avatarId } = await patientsApi.get(CORVERA.id, 'pat_001')
  expect(await patientsApi.avatars(CORVERA.id, [avatarId!])).toHaveLength(1)
  for (const attempt of [() => patientsApi.setAvatar(CORVERA.id, 'pat_001'), () => patientsApi.removeAvatar(CORVERA.id, 'pat_001')]) {
    await expect(attempt()).rejects.toMatchObject({ code: 'permission_denied' })
  }
})
