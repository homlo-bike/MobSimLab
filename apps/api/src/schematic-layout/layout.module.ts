import { Module } from "@nestjs/common";
import { SchematicLayoutController } from "./layout.controller";
import { SchematicLayoutService } from "./layout.service";

/** The Schematic tab's network map laid out with LOOM (ADR-0041 amendment). */
@Module({
  controllers: [SchematicLayoutController],
  providers: [{ provide: SchematicLayoutService, useFactory: () => new SchematicLayoutService() }],
})
export class SchematicLayoutModule {}
