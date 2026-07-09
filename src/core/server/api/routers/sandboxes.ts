import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import { USE_MOCK_DATA } from '@/configs/flags'
import {
  calculateTeamMetricsStep,
  MOCK_SANDBOXES_DATA,
  MOCK_TEAM_METRICS_DATA,
  MOCK_TEAM_METRICS_MAX_DATA,
} from '@/configs/mock-data'
import type { Sandboxes } from '@/core/modules/sandboxes/models'
import { createSandboxesRepository } from '@/core/modules/sandboxes/repository.server'
import {
  GetTeamMetricsMaxSchema,
  GetTeamMetricsSchema,
} from '@/core/modules/sandboxes/schemas'
import { createUserTeamsRepository } from '@/core/modules/teams/user-teams-repository.server'
import { throwTRPCErrorFromRepoError } from '@/core/server/adapters/errors'
import { withTeamAuthedRequestRepository } from '@/core/server/api/middlewares/repository'
import {
  fillTeamMetricsWithZeros,
  transformMetricsToClientMetrics,
} from '@/core/server/functions/sandboxes/utils'
import { createTRPCRouter } from '@/core/server/trpc/init'
import {
  protectedProcedure,
  protectedTeamProcedure,
} from '@/core/server/trpc/procedures'
import { l } from '@/core/shared/clients/logger/logger'

const sandboxesRepositoryProcedure = protectedTeamProcedure.use(
  withTeamAuthedRequestRepository(
    createSandboxesRepository,
    (sandboxesRepository) => ({
      sandboxesRepository,
    })
  )
)

export const sandboxesRouter = createTRPCRouter({
  // QUERIES
  getSandboxes: sandboxesRepositoryProcedure.query(async ({ ctx }) => {
    if (USE_MOCK_DATA) {
      await new Promise((resolve) => setTimeout(resolve, 200))

      const sandboxes = MOCK_SANDBOXES_DATA()

      return {
        sandboxes,
      }
    }

    const sandboxesResult = await ctx.sandboxesRepository.listSandboxes()
    if (!sandboxesResult.ok) {
      throwTRPCErrorFromRepoError(sandboxesResult.error)
    }

    return {
      sandboxes: sandboxesResult.data,
    }
  }),

  getSandboxesMetrics: sandboxesRepositoryProcedure
    .input(
      z.object({
        sandboxIds: z.array(z.string()),
      })
    )
    .query(async ({ ctx, input }) => {
      const { sandboxIds } = input

      if (sandboxIds.length === 0 || USE_MOCK_DATA) {
        return {
          metrics: {},
        }
      }

      const metricsDataResult =
        await ctx.sandboxesRepository.getSandboxesMetrics(sandboxIds)
      if (!metricsDataResult.ok) {
        throwTRPCErrorFromRepoError(metricsDataResult.error)
      }
      const metricsData = metricsDataResult.data
      const metrics = transformMetricsToClientMetrics(metricsData)

      return {
        metrics,
      }
    }),

  getTeamMetrics: sandboxesRepositoryProcedure
    .input(GetTeamMetricsSchema)
    .query(async ({ ctx, input }) => {
      const { startDate: startDateMs, endDate: endDateMs } = input

      // use mock data if enabled
      if (USE_MOCK_DATA) {
        const mockData = MOCK_TEAM_METRICS_DATA(startDateMs, endDateMs)
        const filledMetrics = fillTeamMetricsWithZeros(
          mockData.metrics,
          startDateMs,
          endDateMs,
          mockData.step
        )
        return {
          metrics: filledMetrics,
          step: mockData.step,
        }
      }

      const startS = Math.floor(startDateMs / 1000)
      const endS = Math.floor(endDateMs / 1000)

      // calculate step to determine overfetch amount
      const stepMs = calculateTeamMetricsStep(startDateMs, endDateMs)

      // overfetch by one step
      // the overfetch is accounted for when post-processing the data using fillTeamMetricsWithZeros
      const overfetchS = Math.ceil(stepMs / 1000)

      const metricDataResult =
        await ctx.sandboxesRepository.getTeamMetricsRange(
          startS,
          endS + overfetchS
        )
      if (!metricDataResult.ok) {
        throwTRPCErrorFromRepoError(metricDataResult.error)
      }
      const metricData = metricDataResult.data

      // transform timestamps from seconds to milliseconds
      const metrics = metricData.map(
        (d: {
          concurrentSandboxes: number
          sandboxStartRate: number
          timestampUnix: number
        }) => ({
          concurrentSandboxes: d.concurrentSandboxes,
          sandboxStartRate: d.sandboxStartRate,
          timestamp: d.timestampUnix * 1000,
        })
      )

      // fill gaps with zeros for smooth visualization
      const filledMetrics = fillTeamMetricsWithZeros(
        metrics,
        startDateMs,
        endDateMs,
        stepMs
      )

      return {
        metrics: filledMetrics,
        step: stepMs,
      }
    }),

  getTeamMetricsMax: sandboxesRepositoryProcedure
    .input(GetTeamMetricsMaxSchema)
    .query(async ({ ctx, input }) => {
      const { startDate: startDateMs, endDate: endDateMs, metric } = input

      if (USE_MOCK_DATA) {
        return MOCK_TEAM_METRICS_MAX_DATA(startDateMs, endDateMs, metric)
      }

      // convert milliseconds to seconds for the API
      const startS = Math.floor(startDateMs / 1000)
      const endS = Math.floor(endDateMs / 1000)

      const maxMetricResult = await ctx.sandboxesRepository.getTeamMetricsMax(
        startS,
        endS,
        metric
      )
      if (!maxMetricResult.ok) {
        throwTRPCErrorFromRepoError(maxMetricResult.error)
      }
      const maxMetric = maxMetricResult.data

      // since javascript timestamps are in milliseconds, we want to convert the timestamp back to milliseconds
      const timestampMs = maxMetric.timestampUnix * 1000

      return {
        timestamp: timestampMs,
        value: maxMetric.value,
        metric,
      }
    }),

  // MUTATIONS

  // ADMIN
  // Aggregates sandboxes across every team the caller belongs to. The admin
  // user is a member of all teams (see users_teams), so listUserTeams returns
  // them all and we fan out one listSandboxes call per team.
  getAllTeamsSandboxes: protectedProcedure.query(async ({ ctx }) => {
    if (!ctx.user.isAdmin) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: 'Admin access required',
      })
    }

    const accessToken = ctx.session.access_token

    const userTeamsRepository = createUserTeamsRepository({ accessToken })
    const teamsResult = await userTeamsRepository.listUserTeams()
    if (!teamsResult.ok) {
      throwTRPCErrorFromRepoError(teamsResult.error)
    }

    const teams = teamsResult.data.filter((team) => team.slug)

    const perTeamResults = await Promise.all(
      teams.map(async (team) => {
        const repository = createSandboxesRepository({
          accessToken,
          teamId: team.id,
        })
        const result = await repository.listSandboxes()

        if (!result.ok) {
          l.error({
            key: 'admin:get_all_teams_sandboxes:team_failed',
            team_id: team.id,
            error: result.error,
          })
          return { team, sandboxes: [] as Sandboxes }
        }

        return { team, sandboxes: result.data }
      })
    )

    const sandboxes = perTeamResults.flatMap(({ team, sandboxes: rows }) =>
      rows.map((sandbox) => ({
        ...sandbox,
        teamId: team.id,
        teamName: team.name,
        teamSlug: team.slug,
      }))
    )

    const perTeam = perTeamResults.map(({ team, sandboxes: rows }) => ({
      teamId: team.id,
      teamName: team.name,
      teamSlug: team.slug,
      count: rows.length,
    }))

    return {
      sandboxes,
      perTeam,
      total: sandboxes.length,
    }
  }),
})
